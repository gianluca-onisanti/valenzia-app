/**
 * O desenho do modo Relevo, por cima do mapa: as marcas (o que cada regiao
 * e), a altitude gerada (cores hipsometricas com sombreado), o clima e a
 * sugestao de biomas. Tudo num canvas do tamanho do mapa, refeito por
 * retangulo -- a pincelada so repinta o pedaco que mexeu.
 */
import { BIOMES, BIOME_TYPES, RELIEF_CLASSES, RELIEF_INFO, ELEVATION_OFFSET } from '@valenzia/shared'
import { hexToRgb, type MapBase } from './layers'
import type { MapOverlay } from '../components/MapView'
import type { Rect } from '../types'
import type { ClimateGrid } from './climate'
import { SHADE_ONE, shadeAt, zScaleFor } from './hillshade'

export type ReliefView = 'marcas' | 'altitude' | 'temperatura' | 'chuva' | 'vento' | 'biomas' | 'sombra'

export const RELIEF_VIEWS: { id: ReliefView; label: string; hint: string; needs: 'none' | 'elevation' | 'climate' }[] = [
  { id: 'marcas', label: 'Marcas', hint: 'O que voce marcou em cada regiao', needs: 'none' },
  {
    id: 'altitude',
    label: 'Altitude',
    hint: 'Cores por altitude, sombra das encostas e curvas de nivel a cada 500 m',
    needs: 'elevation',
  },
  { id: 'temperatura', label: 'Temperatura', hint: 'Temperatura media do ano', needs: 'climate' },
  { id: 'chuva', label: 'Chuva', hint: 'Chuva por ano: barlavento e sombra de chuva', needs: 'climate' },
  { id: 'vento', label: 'Vento', hint: 'De onde o vento sopra', needs: 'climate' },
  { id: 'biomas', label: 'Biomas', hint: 'A vegetacao que o clima e o relevo sugerem', needs: 'climate' },
]

/** O que o desenho le. Tudo e lido na hora de pintar: a pincelada muda no lugar. */
export interface ReliefSources {
  base: MapBase
  relief: Uint16Array
  elevation: Uint16Array | null
  climate: ClimateGrid | null
  /** Indice em BIOME_TYPES + 1 por pixel (0 = nada sugerido). */
  suggestion: Uint8Array | null
  /** A sombra pronta (ver shadeMap); sem ela, e calculada na hora. */
  shade: Uint8Array | null
}

/* ---------------------------------------------------------------- cores */

/** Cor RGB de cada codigo de marca (0 = sem marca). */
const MARK_RGB: Uint8Array = (() => {
  const lut = new Uint8Array(256 * 3)
  for (const c of RELIEF_CLASSES) {
    const [r, g, b] = hexToRgb(RELIEF_INFO[c].color)
    const code = RELIEF_INFO[c].code
    lut[code * 3] = r
    lut[code * 3 + 1] = g
    lut[code * 3 + 2] = b
  }
  return lut
})()

/** Rampa de cores: pares (valor, cor), interpolados. */
type Ramp = [number, string][]

function rampLut(ramp: Ramp, min: number, max: number, steps: number): Uint8Array {
  const stops = ramp.map(([v, c]) => [v, ...hexToRgb(c)] as [number, number, number, number])
  const out = new Uint8Array(steps * 3)
  for (let i = 0; i < steps; i++) {
    const v = min + ((max - min) * i) / (steps - 1)
    let k = 0
    while (k < stops.length - 2 && v > stops[k + 1][0]) k++
    const a = stops[k]
    const b = stops[k + 1]
    const t = Math.max(0, Math.min(1, (v - a[0]) / (b[0] - a[0] || 1)))
    out[i * 3] = Math.round(a[1] + (b[1] - a[1]) * t)
    out[i * 3 + 1] = Math.round(a[2] + (b[2] - a[2]) * t)
    out[i * 3 + 2] = Math.round(a[3] + (b[3] - a[3]) * t)
  }
  return out
}

/**
 * Hipsometria classica de atlas: azuis que escurecem com a profundidade;
 * em terra, verde das baixadas, amarelo, marrom das serras e branco dos picos.
 */
const DEPTH_MIN = -11000
const HEIGHT_MAX = 9000
const ELEV_STEPS = 2048
const ELEV_LUT = rampLut(
  [
    [-11000, '#06143a'],
    [-6000, '#0d2b66'],
    [-4000, '#1d4f91'],
    [-2000, '#2f6fae'],
    [-200, '#5c9fd1'],
    [-1, '#8cc4e6'],
    [0, '#5f9e5a'],
    [150, '#7fb36a'],
    [400, '#b8c983'],
    [800, '#d9cf8f'],
    [1400, '#c9a56b'],
    [2200, '#a77b52'],
    [3200, '#8a6650'],
    [4300, '#a59a93'],
    [5500, '#e6e3e0'],
    [9000, '#ffffff'],
  ],
  DEPTH_MIN,
  HEIGHT_MAX,
  ELEV_STEPS,
)

/** Intervalo das curvas de nivel na vista de altitude (m). */
const CONTOUR = 500

const TEMP_LUT = rampLut(
  [
    [-40, '#2a1f6b'],
    [-20, '#3f5fbf'],
    [-5, '#7fb6e6'],
    [5, '#bfe3d0'],
    [15, '#f2e58c'],
    [22, '#f2b155'],
    [28, '#e0612f'],
    [40, '#8f1d1d'],
  ],
  -40,
  40,
  256,
)

const RAIN_LUT = rampLut(
  [
    [0, '#8a5a2b'],
    [250, '#d9b26b'],
    [600, '#efe2a2'],
    [1000, '#a8d58c'],
    [1600, '#4fae7a'],
    [2500, '#2a7fa8'],
    [4000, '#1d3f8f'],
  ],
  0,
  4000,
  256,
)

const WIND_LUT = rampLut(
  [
    [-1, '#e08a3c'],
    [-0.15, '#cdbfa8'],
    [0.15, '#b9c2cc'],
    [1, '#3f7fd0'],
  ],
  -1,
  1,
  256,
)

const BIOME_RGB: Uint8Array = (() => {
  const lut = new Uint8Array((BIOME_TYPES.length + 1) * 3)
  BIOME_TYPES.forEach((t, i) => {
    const [r, g, b] = hexToRgb(BIOMES[t].color)
    lut[(i + 1) * 3] = r
    lut[(i + 1) * 3 + 1] = g
    lut[(i + 1) * 3 + 2] = b
  })
  return lut
})()

/* ----------------------------------------------------------- o desenho */

export interface ReliefCanvas {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  image: ImageData
}

export function createReliefCanvas(width: number, height: number): ReliefCanvas | null {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  return { canvas, ctx, image: ctx.createImageData(width, height) }
}

/**
 * Pinta `rect` (ou tudo) da vista `view`. `kmPerPixel` regula o sombreado.
 */
export function paintRelief(
  target: ReliefCanvas,
  src: ReliefSources,
  view: ReliefView,
  rect: Rect | null,
  kmPerPixel: number,
): void {
  const { base } = src
  const W = base.width
  const H = base.height
  const x0 = rect ? Math.max(0, rect.x0) : 0
  const y0 = rect ? Math.max(0, rect.y0) : 0
  const x1 = rect ? Math.min(W - 1, rect.x1) : W - 1
  const y1 = rect ? Math.min(H - 1, rect.y1) : H - 1
  if (x1 < x0 || y1 < y0) return
  const out = target.image.data
  const elev = src.elevation
  const zScale = zScaleFor(kmPerPixel)
  const climate = src.climate
  const sh = src.shade
  /** A luz do pixel: da sombra pronta, ou calculada (antes da primeira geracao). */
  const light = (x: number, y: number, i: number) =>
    sh ? sh[i] / SHADE_ONE : shadeAt(elev!, W, H, x, y, elev![i] < ELEVATION_OFFSET ? zScale * 0.25 : zScale)

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * W + x
      const o = i * 4
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      if (view === 'marcas') {
        const code = src.relief[i]
        if (code !== 0 && code < 256) {
          r = MARK_RGB[code * 3]
          g = MARK_RGB[code * 3 + 1]
          b = MARK_RGB[code * 3 + 2]
          a = 255
        }
      } else if (view === 'altitude' && elev) {
        const m = elev[i] - ELEVATION_OFFSET
        const k = Math.max(0, Math.min(ELEV_STEPS - 1, Math.round(((m - DEPTH_MIN) / (HEIGHT_MAX - DEPTH_MIN)) * (ELEV_STEPS - 1))))
        let s = 0.35 + 0.75 * light(x, y, i)
        // Curvas de nivel a cada CONTOUR m em terra (a linha fica no pixel de
        // cima da passagem, comparando com o vizinho da direita e o de baixo).
        if (m > 0) {
          const band = Math.floor(m / CONTOUR)
          const right = elev[y * W + (x < W - 1 ? x + 1 : 0)] - ELEVATION_OFFSET
          const down = y < H - 1 ? elev[i + W] - ELEVATION_OFFSET : m
          if ((right > 0 && Math.floor(right / CONTOUR) !== band) || (down > 0 && Math.floor(down / CONTOUR) !== band)) {
            s *= 0.8
          }
        }
        r = Math.min(255, ELEV_LUT[k * 3] * s)
        g = Math.min(255, ELEV_LUT[k * 3 + 1] * s)
        b = Math.min(255, ELEV_LUT[k * 3 + 2] * s)
        a = 255
      } else if (climate && (view === 'temperatura' || view === 'chuva' || view === 'vento')) {
        const land = elev ? elev[i] > ELEVATION_OFFSET : true
        let lut: Uint8Array
        let t: number
        if (view === 'temperatura') {
          lut = TEMP_LUT
          t = (climate.temperatureAt(x, y) + 40) / 80
        } else if (view === 'chuva') {
          lut = RAIN_LUT
          t = climate.rainAt(x, y) / 4000
        } else {
          // Vento: de oeste (azul) ou de leste (laranja), mais forte mais vivo.
          lut = WIND_LUT
          t = 0.5 + 0.5 * climate.windAt(x, y)[0]
        }
        const k = Math.max(0, Math.min(255, Math.round(t * 255)))
        const s = elev && land ? 0.55 + 0.55 * light(x, y, i) : 1
        const dim = land ? 1 : 0.55
        r = Math.min(255, lut[k * 3] * s * dim)
        g = Math.min(255, lut[k * 3 + 1] * s * dim)
        b = Math.min(255, lut[k * 3 + 2] * s * dim)
        a = 255
      } else if (view === 'sombra' && elev) {
        // So a sombra, por cima das vistas normais: escuro na encosta contra a
        // luz, claro na de frente; o plano fica transparente.
        if (elev[i] > ELEVATION_OFFSET) {
          const s = light(x, y, i)
          if (s < 1) a = Math.min(255, (1 - s) * 230)
          else {
            r = g = b = 255
            a = Math.min(255, (s - 1) * 170)
          }
        }
      } else if (view === 'biomas' && src.suggestion) {
        const k = src.suggestion[i]
        if (k !== 0) {
          const s = elev ? 0.6 + 0.5 * light(x, y, i) : 1
          r = Math.min(255, BIOME_RGB[k * 3] * s)
          g = Math.min(255, BIOME_RGB[k * 3 + 1] * s)
          b = Math.min(255, BIOME_RGB[k * 3 + 2] * s)
          a = 255
        }
      }
      out[o] = r
      out[o + 1] = g
      out[o + 2] = b
      out[o + 3] = a
    }
  }
  target.ctx.putImageData(target.image, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1)
  if (view === 'vento' && climate) drawWindArrows(target.ctx, climate, W, x0, y0, x1, y1)
}

/** Distancia entre as setas do vento, em pixels do mapa. */
const ARROW_STEP = 96

/** Setas de para onde o vento sopra, numa grade fixa (a mesma em toda faixa). */
function drawWindArrows(
  ctx: CanvasRenderingContext2D,
  climate: ClimateGrid,
  W: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
) {
  ctx.save()
  // Opaca: a seta que cruza duas faixas e desenhada nas duas, sem somar.
  ctx.strokeStyle = '#f4f7fb'
  ctx.fillStyle = '#f4f7fb'
  ctx.lineWidth = 3
  ctx.lineCap = 'round'
  const half = ARROW_STEP / 2
  // Setas cujo desenho (ate ~25 px do centro) toca o retangulo.
  const reach = 26
  const first = Math.ceil((y0 - reach - half) / ARROW_STEP) * ARROW_STEP + half
  ctx.beginPath()
  ctx.rect(x0, y0, x1 - x0 + 1, y1 - y0 + 1)
  ctx.clip()
  for (let y = first; y <= y1 + reach; y += ARROW_STEP) {
    if (y < 0 || y >= climate.data.H) continue
    for (let x = half; x < W; x += ARROW_STEP) {
      if (x < x0 - reach || x > x1 + reach) continue
      const [u, v] = climate.windAt(x, y)
      const speed = Math.hypot(u, v)
      if (speed < 0.12) continue
      const len = 14 + 26 * Math.min(1, speed)
      const dx = (u / speed) * len
      const dy = (-v / speed) * len
      const tx = x + dx / 2
      const ty = y + dy / 2
      ctx.beginPath()
      ctx.moveTo(x - dx / 2, y - dy / 2)
      ctx.lineTo(tx, ty)
      ctx.stroke()
      const ang = Math.atan2(dy, dx)
      ctx.beginPath()
      ctx.moveTo(tx + Math.cos(ang) * 6, ty + Math.sin(ang) * 6)
      ctx.lineTo(tx + Math.cos(ang + 2.4) * 9, ty + Math.sin(ang + 2.4) * 9)
      ctx.lineTo(tx + Math.cos(ang - 2.4) * 9, ty + Math.sin(ang - 2.4) * 9)
      ctx.closePath()
      ctx.fill()
    }
  }
  ctx.restore()
}

/** Opacidade de cada vista sobre o mapa: as marcas deixam ver o mapa por baixo. */
export function viewAlpha(view: ReliefView): number {
  return view === 'marcas' ? 0.62 : view === 'biomas' ? 0.92 : 1
}

/**
 * Pinta o mapa inteiro em faixas, uma por quadro: trocar de vista nao trava
 * a tela (o mapa inteiro sao ~8 Mpx). `onBand` avisa a cada faixa pronta;
 * a funcao devolvida cancela o que faltar.
 */
export function paintProgressive(
  target: ReliefCanvas,
  sources: () => ReliefSources,
  view: ReliefView,
  kmPerPixel: number,
  onBand: () => void,
): () => void {
  const { width: W, height: H } = sources().base
  const rows = Math.max(8, Math.ceil(200_000 / W))
  let y = 0
  let timer = 0
  let cancelled = false
  // Avisar a cada faixa faria o mapa reenviar o canvas inteiro a cada quadro:
  // no maximo a cada ~150 ms, e no fim.
  let told = 0
  const step = () => {
    if (cancelled) return
    const y1 = Math.min(H - 1, y + rows - 1)
    paintRelief(target, sources(), view, { x0: 0, y0: y, x1: W - 1, y1 }, kmPerPixel)
    y = y1 + 1
    const now = performance.now()
    if (y >= H || now - told > 150) {
      told = now
      onBand()
    }
    if (y < H) timer = window.setTimeout(step, 0)
  }
  step()
  return () => {
    cancelled = true
    clearTimeout(timer)
  }
}

/** O MapOverlay que o mapa desenha, sobre um canvas ja criado. */
export function reliefOverlay(
  target: ReliefCanvas,
  sources: () => ReliefSources,
  view: ReliefView,
  kmPerPixel: number,
): MapOverlay {
  return {
    canvas: target.canvas,
    alpha: viewAlpha(view),
    paint: (rect) => paintRelief(target, sources(), view, rect, kmPerPixel),
  }
}
