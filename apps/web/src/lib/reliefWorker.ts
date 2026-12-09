/**
 * Altitude, clima e sugestao de biomas fora da tela (alguns segundos de
 * conta no mapa inteiro). Com a altitude ja pronta (um corpo salvo), so
 * refaz o clima e a sugestao -- o clima nao e guardado.
 */
import { toElevationValue, ELEVATION_OFFSET, type ReliefSettings } from '@valenzia/shared'
import { computeClimate, suggestBiomes, type ClimateData } from './climate'
import { generateElevation } from './relief'
import { countRegions } from './applyBiomes'
import { shadeMap } from './hillshade'
import { encodeLayerPng } from './png'

export interface ReliefRequest {
  width: number
  height: number
  radiusKm: number
  axialTilt: number
  retrograde: boolean
  /** GROUND_* por pixel. */
  ground: Uint8Array
  marks: Uint16Array
  settings: ReliefSettings
  /** A camada de territorio: a contagem de areas corta na fronteira, como o Aplicar. */
  territory?: Uint16Array
  /** Altitude ja gerada (Uint16 com deslocamento): so o clima e refeito. */
  elevation?: Uint16Array
}

export interface ReliefResult {
  /** Altitude com ELEVATION_OFFSET, pronta para a camada. */
  elevation: Uint16Array
  climate: ClimateData
  /** Indice + 1 em BIOME_TYPES por pixel; 0 na agua. */
  suggestion: Uint8Array
  /** A sombra das encostas, pronta para o desenho (ver shadeMap). */
  shade: Uint8Array
  /** Quantas manchas a sugestao tem, e de quantos tipos. */
  regions: { areas: number; types: number }
  /** Quanto tempo cada etapa levou (ms), para o perfil. */
  timings: Record<string, number>
}

export function runRelief(req: ReliefRequest, progress: (step: string) => void = () => {}): ReliefResult {
  const timings: Record<string, number> = {}
  let t = performance.now()
  const mark = (name: string) => {
    const now = performance.now()
    timings[name] = Math.round(now - t)
    t = now
  }
  let meters: Float32Array
  let elevation: Uint16Array
  if (req.elevation) {
    elevation = req.elevation
    meters = new Float32Array(elevation.length)
    for (let i = 0; i < elevation.length; i++) meters[i] = elevation[i] - ELEVATION_OFFSET
  } else {
    meters = generateElevation(req, progress)
    mark('altitude')
    elevation = new Uint16Array(meters.length)
    for (let i = 0; i < meters.length; i++) elevation[i] = toElevationValue(meters[i])
  }
  const input = { ...req, elevation: meters }
  const climate = computeClimate(input, progress)
  mark('clima')
  const suggestion = suggestBiomes(input, climate, progress)
  const regions = countRegions(suggestion, req.width, req.height, req.territory)
  mark('biomas')
  const shade = shadeMap(elevation, req.width, req.height, (Math.PI * req.radiusKm) / req.height)
  mark('sombra')
  return { elevation, climate, suggestion, shade, regions, timings }
}

/** O que a tela pede: gerar (ou refazer o clima), ou codificar a altitude em PNG. */
type Request =
  | { id: number; req: ReliefRequest }
  | { id: number; encode: Uint16Array; width: number; height: number }

type Message =
  | { id: number; progress: string }
  | { id: number; result: ReliefResult }
  | { id: number; png: Blob }

if (typeof window === 'undefined' && typeof self !== 'undefined') {
  self.onmessage = async (event: MessageEvent<Request>) => {
    const data = event.data
    const post = (m: Message, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer)
    if ('encode' in data) {
      // Codificar 8 Mpx de relevo leva mais de um segundo: aqui, nao na tela.
      post({ id: data.id, png: await encodeLayerPng(data.encode, data.width, data.height) })
      return
    }
    const { id, req } = data
    const result = runRelief(req, (step) => post({ id, progress: step }))
    const c = result.climate
    post({ id, result }, [
      result.elevation.buffer,
      result.suggestion.buffer,
      result.shade.buffer,
      c.seaTemp.buffer,
      c.rain.buffer,
      c.side.buffer,
      c.flow.buffer,
      c.basin.buffer,
      c.coast.buffer,
      c.inland.buffer,
    ] as Transferable[])
  }
}

/**
 * Quem pede: um worker (criado na primeira vez), um pedido por vez -- um
 * pedido novo faz o antigo ser descartado quando chegar.
 */
export function createReliefRunner() {
  let worker: Worker | null = null
  let broken = false
  let next = 0
  let nextEncode = 0
  const waiting = new Map<number, { done: (r: ReliefResult | null) => void; progress: (s: string) => void }>()
  const encoding = new Map<number, (png: Blob | null) => void>()

  const ensure = (): Worker | null => {
    if (worker || broken || typeof Worker === 'undefined') return worker
    try {
      worker = new Worker(new URL('./reliefWorker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (event: MessageEvent<Message>) => {
        const m = event.data
        if ('png' in m) {
          encoding.get(m.id)?.(m.png)
          encoding.delete(m.id)
          return
        }
        const w = waiting.get(m.id)
        if (!w) return
        if ('progress' in m) {
          if (m.id === next) w.progress(m.progress)
          return
        }
        waiting.delete(m.id)
        w.done(m.id === next ? m.result : null)
      }
      worker.onerror = () => {
        for (const w of waiting.values()) w.done(null)
        waiting.clear()
        for (const done of encoding.values()) done(null)
        encoding.clear()
      }
    } catch {
      broken = true
      worker = null
    }
    return worker
  }

  return {
    /** As camadas vao transferidas: mande copias. */
    run(req: ReliefRequest, progress: (step: string) => void): Promise<ReliefResult | null> {
      const id = ++next
      const w = ensure()
      if (!w) {
        return new Promise((resolve) => {
          // Sem worker: na tela mesmo, depois de pintar o aviso.
          setTimeout(() => resolve(runRelief(req, progress)), 30)
        })
      }
      return new Promise((resolve) => {
        waiting.set(id, { done: resolve, progress })
        const transfer: Transferable[] = [req.ground.buffer as ArrayBuffer, req.marks.buffer as ArrayBuffer]
        if (req.elevation) transfer.push(req.elevation.buffer as ArrayBuffer)
        if (req.territory) transfer.push(req.territory.buffer as ArrayBuffer)
        w.postMessage({ id, req }, transfer)
      })
    },
    /** A altitude em PNG, codificada no worker (a camada vai transferida: mande copia). */
    encode(layer: Uint16Array, width: number, height: number): Promise<Blob | null> {
      const w = ensure()
      if (!w) return encodeLayerPng(layer, width, height)
      const id = ++nextEncode
      return new Promise((resolve) => {
        encoding.set(id, resolve)
        w.postMessage({ id, encode: layer, width, height }, [layer.buffer as ArrayBuffer])
      })
    },
    dispose() {
      worker?.terminate()
      worker = null
      for (const w of waiting.values()) w.done(null)
      waiting.clear()
      for (const done of encoding.values()) done(null)
      encoding.clear()
    },
  }
}
