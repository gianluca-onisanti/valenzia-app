/**
 * Contagens de limpeza fora da tela: manchas do terreno e fiapos sem dono
 * varrem o mapa inteiro (~100+ ms cada). Na linha principal isso dava um
 * soluco no pincel quando caia no meio de uma pincelada; aqui so atrasa o
 * numero que aparece na aba. So contam -- consertar continua na tela, com o
 * journal do desfazer.
 */
import { terrainSpecks, territorySlivers, type SliverReport, type SpeckReport } from './layers'

export type ScanRequest =
  | {
      kind: 'specks'
      terrain: Uint16Array
      width: number
      height: number
      maxSize: number
    }
  | {
      kind: 'slivers'
      terrain: Uint16Array
      territory: Uint16Array
      phaseBit: Uint8Array
      /** Bit da fase de cada slot de territorio (o que o fiapo pode virar). */
      slotBit: Uint8Array
      width: number
      height: number
      maxSize: number
    }

export type ScanResult = SpeckReport | SliverReport

/** A conta em si (no worker, ou aqui mesmo se nao houver worker). */
export function runScan(req: ScanRequest): ScanResult {
  if (req.kind === 'specks') {
    const { count, pixels } = terrainSpecks(req.terrain, req.width, req.height, req.maxSize)
    return { count, pixels }
  }
  const base = { width: req.width, height: req.height, terrain: req.terrain, phaseBit: req.phaseBit }
  const bits = req.slotBit
  return territorySlivers(req.territory, base, req.maxSize, (slot) => bits[slot])
}

// So escuta quando roda como worker (nao quando importado pela tela).
if (typeof window === 'undefined' && typeof self !== 'undefined') {
  self.onmessage = (event: MessageEvent<{ id: number; req: ScanRequest }>) => {
    const result = runScan(event.data.req)
    ;(self as unknown as Worker).postMessage({ id: event.data.id, result })
  }
}

/**
 * Quem pede as contagens: um worker so, uma fila. Cada tipo de contagem vale
 * so pelo pedido mais novo -- um mais velho que ainda chegar e descartado
 * (null), para o numero nunca voltar no tempo.
 */
export function createScanner() {
  let worker: Worker | null = null
  let broken = false
  let next = 0
  const latest = new Map<ScanRequest['kind'], number>()
  const waiting = new Map<number, (result: ScanResult) => void>()

  const ensure = (): Worker | null => {
    if (worker || broken || typeof Worker === 'undefined') return worker
    try {
      worker = new Worker(new URL('./scanWorker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (event: MessageEvent<{ id: number; result: ScanResult }>) => {
        const done = waiting.get(event.data.id)
        waiting.delete(event.data.id)
        done?.(event.data.result)
      }
    } catch {
      broken = true
      worker = null
    }
    return worker
  }

  return {
    /** O pedido leva copias das camadas: o mapa pode mudar enquanto conta. */
    run<T extends ScanResult>(req: ScanRequest): Promise<T | null> {
      const id = ++next
      latest.set(req.kind, id)
      const w = ensure()
      if (!w) {
        const result = runScan(req) as T
        return Promise.resolve(result)
      }
      return new Promise((resolve) => {
        waiting.set(id, (result) => resolve(latest.get(req.kind) === id ? (result as T) : null))
        const transfer = [req.terrain.buffer as ArrayBuffer]
        if (req.kind === 'slivers') {
          transfer.push(req.territory.buffer as ArrayBuffer, req.phaseBit.buffer as ArrayBuffer)
        }
        w.postMessage({ id, req }, transfer)
      })
    },
    dispose() {
      worker?.terminate()
      worker = null
      waiting.clear()
    },
  }
}
