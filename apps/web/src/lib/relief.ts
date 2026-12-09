/**
 * O gerador de altitude. Recebe o mapa (o que e terra e o que e mar) e as
 * marcas do modo Relevo, e devolve a altitude de cada pixel em metros.
 *
 * Trabalha em tres resolucoes, para caber em poucos segundos num mapa de
 * 4096x2048:
 *  - grade grossa (~1024 de largura): distancias da costa, regioes marcadas
 *    e a altitude de base de cada uma, misturadas sem degrau;
 *  - grade media (~2048): o detalhe de ruido (cristas, colinas, ondulacao);
 *  - resolucao cheia: interpolacao das duas, uma oitava fina, picos, vulcoes,
 *    vales, as regras duras (terra acima do mar, mar abaixo) e a erosao.
 *
 * As faixas de altura de cada marca estao em SHAPES, perto do topo.
 */
import { RELIEF_INFO, type ReliefSettings } from '@valenzia/shared'
import { SphereSampler, billow, createNoise3, fbm, ridged, rng, smoothstep } from './noise'

/** O que o pixel e, para o gerador: terra, mar ou nada (gas). */
export const GROUND_NONE = 0
export const GROUND_LAND = 1
export const GROUND_WATER = 2

export interface ReliefInput {
  width: number
  height: number
  radiusKm: number
  /** GROUND_* por pixel. */
  ground: Uint8Array
  /** As marcas (codigos de RELIEF_INFO; 0 = automatico). */
  marks: Uint16Array
  settings: ReliefSettings
}

/* ------------------------------------------------------------ as marcas */

const C = {
  baixada: RELIEF_INFO.baixada.code,
  planicie: RELIEF_INFO.planicie.code,
  colinas: RELIEF_INFO.colinas.code,
  morros: RELIEF_INFO.morros.code,
  planalto: RELIEF_INFO.planalto.code,
  altiplano: RELIEF_INFO.altiplano.code,
  montanhas: RELIEF_INFO.montanhas.code,
  cordilheira: RELIEF_INFO.cordilheira.code,
  vulcao: RELIEF_INFO.vulcao.code,
  vale: RELIEF_INFO.vale.code,
  plataforma: RELIEF_INFO.plataforma.code,
  abissal: RELIEF_INFO.abissal.code,
  dorsal: RELIEF_INFO.dorsal.code,
  fossa: RELIEF_INFO.fossa.code,
  montes: RELIEF_INFO['montes-submarinos'].code,
}

/**
 * A forma de cada marca: altitude de base e amplitude de cada tipo de ruido
 * (m), ate onde da borda a amplitude chega ao maximo (km), e se a borda e
 * uma escarpa (`sharp`: planalto, fossa) em vez de rampa larga.
 */
interface Shape {
  base: number
  ridged: number
  billow: number
  fbm: number
  rampKm: number
  sharp?: boolean
  /** A amplitude cresce para o eixo (o meio) da regiao: cordilheira, dorsal. */
  axis?: boolean
}

const SHAPES: Record<number, Shape> = {
  [C.baixada]: { base: 25, ridged: 0, billow: 0, fbm: 10, rampKm: 30 },
  [C.planicie]: { base: 70, ridged: 0, billow: 8, fbm: 22, rampKm: 30 },
  [C.colinas]: { base: 150, ridged: 0, billow: 140, fbm: 30, rampKm: 25 },
  [C.morros]: { base: 280, ridged: 520, billow: 110, fbm: 40, rampKm: 30 },
  [C.planalto]: { base: 850, ridged: 0, billow: 50, fbm: 90, rampKm: 20, sharp: true },
  [C.altiplano]: { base: 3700, ridged: 250, billow: 60, fbm: 170, rampKm: 30, sharp: true },
  [C.montanhas]: { base: 900, ridged: 2000, billow: 150, fbm: 60, rampKm: 70 },
  // A cordilheira tira a amplitude do pico escolhido (ver peakRange).
  [C.cordilheira]: { base: 1700, ridged: 0, billow: 200, fbm: 80, rampKm: 90, axis: true },
  [C.vulcao]: { base: 300, ridged: 120, billow: 40, fbm: 30, rampKm: 20 },
  [C.vale]: { base: 0, ridged: 0, billow: 0, fbm: 0, rampKm: 10 },
  [C.plataforma]: { base: -110, ridged: 0, billow: 0, fbm: 30, rampKm: 30 },
  [C.abissal]: { base: -4800, ridged: 0, billow: 0, fbm: 260, rampKm: 80 },
  [C.dorsal]: { base: -3700, ridged: 600, billow: 0, fbm: 120, rampKm: 60, axis: true, sharp: true },
  [C.fossa]: { base: -5600, ridged: 0, billow: 0, fbm: 120, rampKm: 40, axis: true, sharp: true },
  [C.montes]: { base: -4300, ridged: 0, billow: 0, fbm: 200, rampKm: 40 },
}

/** Marcas que aceitam encosta abrupta ate a agua (costa de fiorde, falesia). */
const STEEP_COAST = new Set([C.montanhas, C.cordilheira, C.morros, C.vulcao, C.altiplano])

/** Tamanho das feicoes de cada ruido, em km. */
const RIDGE_KM = 85
const BILLOW_KM = 55
const FBM_KM = 220
const FINE_KM = 22
/** Ruido de baixissima frequencia que alterna trechos calmos e trechos de picos. */
const MOOD_KM = 900
/** Bacias e planaltos naturais na terra sem marca. */
const AUTO_KM = 1500

/* ------------------------------------------------------------- grades */

export interface Grid {
  w: number
  h: number
  /** Quantos pixels cheios por celula, em cada direcao. */
  f: number
  /** km de uma celula na vertical; na horizontal, vezes cos(lat). */
  kmY: number
  cosLat: Float64Array
}

export function makeGrid(W: number, H: number, f: number, radiusKm: number): Grid {
  const w = Math.max(8, Math.round(W / f))
  const h = Math.max(4, Math.round(H / f))
  const cosLat = new Float64Array(h)
  for (let y = 0; y < h; y++) {
    const lat = Math.PI / 2 - ((y + 0.5) / h) * Math.PI
    cosLat[y] = Math.max(0.02, Math.cos(lat))
  }
  return { w, h, f: W / w, kmY: (Math.PI * radiusKm) / h, cosLat }
}

/**
 * Distancia (km) de cada celula ate a fonte mais perto (fonte = 1). Chanfro
 * de 8 vizinhos com o custo horizontal encolhendo com a latitude; da a volta
 * em x. Duas idas e voltas bastam para o mapa inteiro.
 */
export function chamfer(source: Uint8Array, g: Grid): Float32Array {
  const { w, h } = g
  const d = new Float32Array(w * h).fill(Infinity)
  for (let i = 0; i < d.length; i++) if (source[i]) d[i] = 0
  const dy = g.kmY
  for (let round = 0; round < 2; round++) {
    // ida: de cima para baixo, esquerda para direita (duas voltas em x)
    for (let y = 0; y < h; y++) {
      const dx = g.kmY * g.cosLat[y]
      const dxUp = y > 0 ? g.kmY * g.cosLat[y - 1] : dx
      const diag = Math.sqrt(((dx + dxUp) / 2) ** 2 + dy * dy)
      const row = y * w
      for (let k = 0; k < 2 * w; k++) {
        const x = k % w
        const i = row + x
        let v = d[i]
        const xl = x === 0 ? w - 1 : x - 1
        const xr = x === w - 1 ? 0 : x + 1
        const left = d[row + xl] + dx
        if (left < v) v = left
        if (y > 0) {
          const up = row - w
          const a = d[up + x] + dy
          if (a < v) v = a
          const b = d[up + xl] + diag
          if (b < v) v = b
          const c = d[up + xr] + diag
          if (c < v) v = c
        }
        d[i] = v
      }
    }
    // volta: de baixo para cima, direita para esquerda
    for (let y = h - 1; y >= 0; y--) {
      const dx = g.kmY * g.cosLat[y]
      const dxDown = y < h - 1 ? g.kmY * g.cosLat[y + 1] : dx
      const diag = Math.sqrt(((dx + dxDown) / 2) ** 2 + dy * dy)
      const row = y * w
      for (let k = 2 * w - 1; k >= 0; k--) {
        const x = k % w
        const i = row + x
        let v = d[i]
        const xl = x === 0 ? w - 1 : x - 1
        const xr = x === w - 1 ? 0 : x + 1
        const right = d[row + xr] + dx
        if (right < v) v = right
        if (y < h - 1) {
          const down = row + w
          const a = d[down + x] + dy
          if (a < v) v = a
          const b = d[down + xl] + diag
          if (b < v) v = b
          const c = d[down + xr] + diag
          if (c < v) v = c
        }
        d[i] = v
      }
    }
  }
  return d
}

/** Media movel separavel (raio r celulas), dando a volta em x. */
export function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r <= 0) return src.slice()
  const tmp = new Float32Array(w * h)
  const out = new Float32Array(w * h)
  const n = 2 * r + 1
  for (let y = 0; y < h; y++) {
    const row = y * w
    let sum = 0
    for (let k = -r; k <= r; k++) sum += src[row + ((k % w) + w) % w]
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / n
      sum += src[row + ((x + r + 1) % w)] - src[row + ((x - r) % w + w) % w]
    }
  }
  // Vertical por linhas inteiras (somas por coluna): anda na ordem da memoria.
  const col = new Float64Array(w)
  let cnt = 0
  for (let y = 0; y <= Math.min(r, h - 1); y++) {
    const row = y * w
    for (let x = 0; x < w; x++) col[x] += tmp[row + x]
    cnt++
  }
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) out[row + x] = col[x] / cnt
    const add = y + r + 1
    if (add < h) {
      const ra = add * w
      for (let x = 0; x < w; x++) col[x] += tmp[ra + x]
      cnt++
    }
    const drop = y - r
    if (drop >= 0) {
      const rd = drop * w
      for (let x = 0; x < w; x++) col[x] -= tmp[rd + x]
      cnt--
    }
  }
  return out
}

/** Tres medias seguidas: quase uma gaussiana. */
function blur3(src: Float32Array, w: number, h: number, r: number): Float32Array {
  return boxBlur(boxBlur(boxBlur(src, w, h, r), w, h, r), w, h, r)
}

/**
 * Media so entre as celulas de `mask` (convolucao normalizada): a terra nao
 * se mistura com o fundo do mar, nem o mar com a terra.
 */
function maskedBlur(src: Float32Array, mask: Uint8Array, w: number, h: number, r: number, passes: number): Float32Array {
  let num: Float32Array = new Float32Array(w * h)
  let den: Float32Array = new Float32Array(w * h)
  for (let i = 0; i < num.length; i++) {
    if (mask[i]) {
      num[i] = src[i]
      den[i] = 1
    }
  }
  for (let p = 0; p < passes; p++) {
    num = boxBlur(num, w, h, r)
    den = boxBlur(den, w, h, r)
  }
  const out = new Float32Array(w * h)
  for (let i = 0; i < out.length; i++) out[i] = mask[i] ? (den[i] > 1e-6 ? num[i] / den[i] : src[i]) : src[i]
  return out
}

/** Le `src` (grade g) no ponto continuo (gx, gy) da grade, com volta em x. */
export function bilinear(src: Float32Array, g: Grid, gx: number, gy: number): number {
  const { w, h } = g
  let x0 = Math.floor(gx)
  const tx = gx - x0
  let y0 = Math.floor(gy)
  let ty = gy - y0
  if (y0 < 0) {
    y0 = 0
    ty = 0
  } else if (y0 >= h - 1) {
    y0 = h - 1
    ty = 0
  }
  const y1 = y0 < h - 1 ? y0 + 1 : y0
  x0 = ((x0 % w) + w) % w
  const x1 = x0 === w - 1 ? 0 : x0 + 1
  const a = src[y0 * w + x0]
  const b = src[y0 * w + x1]
  const c = src[y1 * w + x0]
  const d = src[y1 * w + x1]
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty
}

/**
 * Tabelas por coluna e por linha para ler a grade `g` num raster `W`x`H` sem
 * divisao nem modulo por pixel (a leitura de cada pixel e so 4 acessos).
 */
export interface Resampler {
  w: number
  x0: Int32Array
  x1: Int32Array
  tx: Float32Array
  /** Inicio da linha de cima e de baixo (ja vezes w). */
  r0: Int32Array
  r1: Int32Array
  ty: Float32Array
}

export function resampler(g: Grid, W: number, H: number): Resampler {
  const x0 = new Int32Array(W)
  const x1 = new Int32Array(W)
  const tx = new Float32Array(W)
  const r0 = new Int32Array(H)
  const r1 = new Int32Array(H)
  const ty = new Float32Array(H)
  for (let x = 0; x < W; x++) {
    const gx = ((x + 0.5) * g.w) / W - 0.5
    const f = Math.floor(gx)
    tx[x] = gx - f
    const a = ((f % g.w) + g.w) % g.w
    x0[x] = a
    x1[x] = a === g.w - 1 ? 0 : a + 1
  }
  for (let y = 0; y < H; y++) {
    const gy = ((y + 0.5) * g.h) / H - 0.5
    let f = Math.floor(gy)
    let t = gy - f
    if (f < 0) {
      f = 0
      t = 0
    } else if (f >= g.h - 1) {
      f = g.h - 1
      t = 0
    }
    r0[y] = f * g.w
    r1[y] = Math.min(g.h - 1, f + 1) * g.w
    ty[y] = t
  }
  return { w: g.w, x0, x1, tx, r0, r1, ty }
}

/** O valor de `src` no pixel (x, y), pela tabela. */
export function sample(src: Float32Array, s: Resampler, x: number, y: number): number {
  const a0 = s.x0[x]
  const a1 = s.x1[x]
  const t = s.tx[x]
  const r0 = s.r0[y]
  const r1 = s.r1[y]
  const top = src[r0 + a0] + (src[r0 + a1] - src[r0 + a0]) * t
  const bottom = src[r1 + a0] + (src[r1 + a1] - src[r1 + a0]) * t
  return top + (bottom - top) * s.ty[y]
}

/** Componentes conexas (4 vizinhos, volta em x) das celulas com `cls[i] === code`. */
function components(cls: Uint16Array, g: Grid, code: number): { label: Int32Array; count: number } {
  const { w, h } = g
  const label = new Int32Array(w * h).fill(-1)
  const stack = new Int32Array(w * h)
  let count = 0
  for (let s = 0; s < label.length; s++) {
    if (cls[s] !== code || label[s] !== -1) continue
    let top = 0
    stack[top++] = s
    label[s] = count
    while (top > 0) {
      const i = stack[--top]
      const x = i % w
      const y = (i - x) / w
      const n = [y * w + (x === 0 ? w - 1 : x - 1), y * w + (x === w - 1 ? 0 : x + 1), y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]
      for (const j of n) {
        if (j < 0 || label[j] !== -1 || cls[j] !== code) continue
        label[j] = count
        stack[top++] = j
      }
    }
    count++
  }
  return { label, count }
}

/* ------------------------------------------------------------- o gerador */

export type Progress = (step: string) => void

/**
 * Gera a altitude (metros, Float32) de cada pixel. Mesma entrada, mesma
 * saida: tudo aleatorio vem da semente.
 */
export function generateElevation(input: ReliefInput, progress: Progress = () => {}): Float32Array {
  const { width: W, height: H, radiusKm, ground, marks, settings } = input
  const kmPx = (Math.PI * radiusKm) / H
  const rho = 0.35 + 1.3 * settings.roughness
  const kappa = settings.continent
  const seed = settings.seed >>> 0
  const noiseA = createNoise3(seed)
  const noiseB = createNoise3(seed ^ 0x9e3779b9)
  const noiseC = createNoise3(seed ^ 0x51ed270b)
  const random = rng(seed ^ 0x2545f491)

  /* ---- 1. grade grossa: o que cada celula e ------------------------ */
  progress('Lendo as marcas')
  const L = makeGrid(W, H, Math.max(1, Math.round(W / 1024)), radiusKm)
  const n = L.w * L.h
  const landL = new Uint8Array(n)
  const waterL = new Uint8Array(n)
  const clsL = new Uint16Array(n)
  {
    const landCount = new Uint32Array(n)
    const waterCount = new Uint32Array(n)
    const total = new Uint32Array(n)
    // Histograma das marcas por celula: so 26 codigos, conta direto.
    const hist = new Uint16Array(n * 26)
    for (let y = 0; y < H; y++) {
      const cy = Math.min(L.h - 1, Math.floor(y / L.f))
      for (let x = 0; x < W; x++) {
        const c = cy * L.w + Math.min(L.w - 1, Math.floor(x / L.f))
        const i = y * W + x
        total[c]++
        if (ground[i] === GROUND_LAND) landCount[c]++
        else if (ground[i] === GROUND_WATER) waterCount[c]++
        const m = marks[i]
        if (m > 0 && m < 26) hist[c * 26 + m]++
      }
    }
    for (let c = 0; c < n; c++) {
      const isLand = landCount[c] >= waterCount[c] && landCount[c] > 0
      landL[c] = isLand ? 1 : 0
      waterL[c] = !isLand && waterCount[c] > 0 ? 1 : 0
      // A marca da celula: a mais comum, se cobrir ao menos 30% dela e for
      // da fase certa (marca de terra em celula de terra).
      let best = 0
      let bestN = 0
      for (let m = 1; m < 26; m++) {
        const k = hist[c * 26 + m]
        if (k > bestN) {
          best = m
          bestN = k
        }
      }
      if (best && bestN >= total[c] * 0.3) {
        const land = best < 20
        if ((land && isLand) || (!land && waterL[c])) clsL[c] = best
      }
    }
  }

  /* ---- 2. distancias -------------------------------------------------- */
  progress('Medindo a costa')
  const dLand = chamfer(waterL, L) // em terra: ate a agua
  const dSea = chamfer(landL, L) // no mar: ate a terra
  // Dentro de cada marca: ate a borda dela. E o eixo (distancia relativa).
  const dIn = new Float32Array(n)
  const axis = new Float32Array(n)
  /** Maior distancia a borda da regiao de cada celula (o "meio-largura"). */
  const halfWidth = new Float32Array(n)
  const present = new Set<number>()
  for (let c = 0; c < n; c++) if (clsL[c]) present.add(clsL[c])
  const compOf = new Map<number, { label: Int32Array; count: number }>()
  for (const code of present) {
    const outside = new Uint8Array(n)
    for (let c = 0; c < n; c++) outside[c] = clsL[c] === code ? 0 : 1
    const d = chamfer(outside, L)
    const comp = components(clsL, L, code)
    compOf.set(code, comp)
    const maxBy = new Float32Array(comp.count)
    for (let c = 0; c < n; c++) {
      if (clsL[c] !== code) continue
      dIn[c] = d[c]
      const k = comp.label[c]
      if (d[c] > maxBy[k]) maxBy[k] = d[c]
    }
    for (let c = 0; c < n; c++) {
      if (clsL[c] !== code) continue
      const m = maxBy[comp.label[c]]
      halfWidth[c] = m
      axis[c] = m > 0 ? dIn[c] / m : 0
    }
  }

  /* ---- 3. altitude de base e amplitudes ------------------------------- */
  progress('Assentando as formas')
  const sL = new SphereSampler(L.w, L.h, radiusKm)
  const pt = new Float64Array(3)
  const baseRaw = new Float32Array(n)
  const ampR = new Float32Array(n)
  const ampB = new Float32Array(n)
  const ampF = new Float32Array(n)
  const sharp = new Float32Array(n)
  const mood = new Float32Array(n)
  const peakTop = settings.peak
  for (let y = 0; y < L.h; y++) {
    for (let x = 0; x < L.w; x++) {
      const c = y * L.w + x
      sL.point(x, y, MOOD_KM, pt)
      // Trechos calmos (com passagens) e trechos de pico: 0,35 a 1,15.
      mood[c] = 0.35 + 0.8 * smoothstep(-0.35, 0.45, fbm(noiseC, pt[0], pt[1], pt[2], 3))
      const code = clsL[c]
      const shape = code ? SHAPES[code] : null
      if (landL[c]) {
        sL.point(x, y, AUTO_KM, pt)
        const big = fbm(noiseB, pt[0], pt[1], pt[2], 4)
        // Sem marca: planicie costeira subindo para o interior, com
        // baixadas e planaltos naturais pelo ruido grande.
        const auto = kappa * (15 + 300 * smoothstep(0, 900, dLand[c]) + 260 * big)
        if (!shape || code === C.vale) {
          baseRaw[c] = Math.max(8, auto)
          const hills = smoothstep(0.1, 0.55, fbm(noiseA, pt[0] * 1.7, pt[1] * 1.7, pt[2] * 1.7, 3))
          ampR[c] = 420 * rho * hills * kappa
          ampB[c] = 90 * rho
          ampF[c] = 55 * rho
          continue
        }
        // Serra de eixo (cordilheira): cresce para o meio; numa regiao muito
        // larga, ja esta inteira a ~300 km da borda.
        const env = shape.axis
          ? Math.max(Math.pow(smoothstep(0, 1, axis[c]), 0.85), smoothstep(0, 300, dIn[c]))
          : smoothstep(0, shape.rampKm, dIn[c])
        let base = shape.base
        if (code === C.planalto || code === C.altiplano) base *= code === C.planalto ? kappa : Math.sqrt(kappa)
        else if (code !== C.baixada && code !== C.planicie) base = base * (0.6 + 0.4 * kappa)
        if (code === C.cordilheira) {
          // A cordilheira sobe para o eixo; regiao estreita fica mais baixa.
          const size = 0.7 + 0.3 * smoothstep(15, 140, halfWidth[c])
          base += 900 * env * size
          ampR[c] = Math.max(0, peakTop * 0.72 * size - base) * env * rho
        } else {
          ampR[c] = shape.ridged * env * rho
        }
        if (code === C.baixada) base = Math.min(base, auto * 0.35)
        else if (code === C.planicie) base = Math.min(base, Math.max(40, auto * 0.6))
        else if (!shape.sharp) {
          // Sem escarpa, a serra nasce do terreno em volta: contrafortes, nao muro.
          base = Math.max(8, auto) + (base - Math.max(8, auto)) * smoothstep(0, Math.max(40, shape.rampKm), dIn[c])
        }
        baseRaw[c] = base
        ampB[c] = shape.billow * rho * (0.4 + 0.6 * env)
        ampF[c] = shape.fbm * rho
        if (shape.sharp) sharp[c] = 1
      } else if (waterL[c]) {
        sL.point(x, y, 1200, pt)
        const d = dSea[c]
        const shelf = 50 + 150 * smoothstep(-0.5, 0.6, fbm(noiseB, pt[0], pt[1], pt[2], 3))
        let depth: number
        if (d < shelf) depth = -(15 + 165 * Math.pow(d / shelf, 1.3))
        else if (d < shelf + 110) depth = -180 - 3600 * smoothstep(0, 1, (d - shelf) / 110)
        else depth = -3800 - 1000 * smoothstep(0, 1500, d - shelf - 110)
        ampF[c] = 60 + 220 * smoothstep(shelf, shelf + 200, d)
        if (!shape) {
          baseRaw[c] = depth
          continue
        }
        const env = shape.axis ? smoothstep(0, 1, axis[c]) : smoothstep(0, shape.rampKm, dIn[c])
        let base = shape.base
        if (code === C.plataforma) base = Math.max(-200, Math.min(-25, depth * 0.3))
        if (code === C.dorsal) {
          // A crista sobe ate ~1,5 km da superficie, com a fenda no eixo.
          base += 2200 * Math.pow(env, 1.1) - 450 * smoothstep(0.86, 1, axis[c])
          ampR[c] = shape.ridged * env * rho
        }
        if (code === C.fossa) base -= 4800 * env
        if (code === C.montes || code === C.abissal) base = Math.min(base, depth)
        baseRaw[c] = base
        ampF[c] = shape.fbm * rho
        if (shape.sharp) sharp[c] = 1
      }
    }
  }

  // Misturas: terra com terra, mar com mar. Escarpa (planalto, fossa) com a
  // mistura curta; o resto com a larga.
  const wide = maskedBlur(baseRaw, landL, L.w, L.h, 2, 3)
  const wideSea = maskedBlur(baseRaw, waterL, L.w, L.h, 2, 3)
  const narrow = maskedBlur(baseRaw, landL, L.w, L.h, 1, 1)
  const narrowSea = maskedBlur(baseRaw, waterL, L.w, L.h, 1, 1)
  const sharpness = blur3(sharp, L.w, L.h, 1)
  const baseL = new Float32Array(n)
  for (let c = 0; c < n; c++) {
    const s = Math.min(1, sharpness[c] * 2.2)
    if (landL[c]) baseL[c] = wide[c] * (1 - s) + narrow[c] * s
    else if (waterL[c]) baseL[c] = wideSea[c] * (1 - s) + narrowSea[c] * s
  }
  const ampRb = maskedBlur(ampR, landL, L.w, L.h, 1, 2)
  const ampRs = maskedBlur(ampR, waterL, L.w, L.h, 1, 2)
  const ampBb = maskedBlur(ampB, landL, L.w, L.h, 1, 2)
  const ampFb = maskedBlur(ampF, landL, L.w, L.h, 1, 2)
  const ampFs = maskedBlur(ampF, waterL, L.w, L.h, 1, 2)
  const landF = new Float32Array(n)
  for (let c = 0; c < n; c++) {
    landF[c] = landL[c]
    if (waterL[c]) {
      ampRb[c] = ampRs[c]
      ampFb[c] = ampFs[c]
      ampBb[c] = 0
    }
  }

  const cellKm = (c: number) => {
    const y = Math.floor(c / L.w)
    return L.kmY * Math.max(L.cosLat[y], 0.2)
  }
  /** Sitios espalhados (disco de Poisson) dentro das celulas de `code` que passam em `ok`. */
  const sites = (code: number, ok: (c: number) => boolean, spacingKm: number) => {
    const comp = compOf.get(code)
    if (!comp) return [] as { c: number; comp: number }[]
    const cells: number[] = []
    for (let c = 0; c < n; c++) if (clsL[c] === code && ok(c)) cells.push(c)
    for (let i = cells.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      const t = cells[i]
      cells[i] = cells[j]
      cells[j] = t
    }
    const chosen: { c: number; comp: number; x: number; y: number }[] = []
    // Baldes do tamanho do espacamento (na vertical): so os vizinhos contam.
    const bs = Math.max(1, Math.floor(spacingKm / L.kmY))
    const bw = Math.ceil(L.w / bs)
    const bh = Math.ceil(L.h / bs)
    const buckets = new Map<number, number[]>()
    for (const c of cells) {
      const x = c % L.w
      const y = (c - x) / L.w
      const bx = Math.floor(x / bs)
      const by = Math.floor(y / bs)
      // Perto do polo a celula encolhe em x: o raio em baldes cresce.
      const reach = Math.min(bw, Math.ceil(spacingKm / (bs * cellKm(c))) + 1)
      let tooClose = false
      for (let dy = -1; dy <= 1 && !tooClose; dy++) {
        const yy = by + dy
        if (yy < 0 || yy >= bh) continue
        for (let dx = -reach; dx <= reach && !tooClose; dx++) {
          const list = buckets.get(yy * bw + (((bx + dx) % bw) + bw) % bw)
          if (!list) continue
          for (const k of list) {
            const s = chosen[k]
            let ddx = Math.abs(s.x - x)
            ddx = Math.min(ddx, L.w - ddx)
            if (Math.hypot(ddx * cellKm(c), (s.y - y) * L.kmY) < spacingKm) {
              tooClose = true
              break
            }
          }
        }
      }
      if (tooClose) continue
      const key = by * bw + bx
      const list = buckets.get(key)
      if (list) list.push(chosen.length)
      else buckets.set(key, [chosen.length])
      chosen.push({ c, comp: comp.label[c], x, y })
    }
    return chosen
  }


  /*
   * Macicos: onde a serra e mais alta. Em vez de espetar picos de um pixel,
   * as cristas do ruido ficam mais altas numa regiao larga (gaussiana de 50
   * a 190 km) em volta de cada sitio: os picos saem das proprias cristas, com
   * os vales e passagens entre elas. O mais alto de cada cordilheira mira o
   * pico escolhido.
   */
  const summits: { c: number; target: number; r: number }[] = []
  const raiseMassifs = (
    code: number,
    spacing: number,
    rMin: number,
    rMax: number,
    topFor: (c: number, best: boolean) => number,
  ) => {
    const list = sites(code, (c) => axis[c] > 0.4, spacing)
    const bestOf = new Map<number, number>()
    for (const s of list) {
      const cur = bestOf.get(s.comp)
      if (cur === undefined || axis[s.c] > axis[cur]) bestOf.set(s.comp, s.c)
    }
    for (const s of list) {
      const best = bestOf.get(s.comp) === s.c
      const target = topFor(s.c, best)
      const r = Math.max(rMin, Math.min(rMax, halfWidth[s.c] * 0.7)) * (0.8 + 0.4 * random())
      // O que as cristas ja somam ali (num pico de ruido, ~0,85 da amplitude).
      const peakGain = Math.max(0.3, mood[s.c] * 0.85)
      const lift = (target - baseL[s.c]) / peakGain - ampRb[s.c]
      if (best) summits.push({ c: s.c, target, r })
      if (lift <= 0) continue
      const ry = Math.ceil((1.6 * r) / L.kmY)
      const sx = s.c % L.w
      const sy = (s.c - sx) / L.w
      for (let dy = -ry; dy <= ry; dy++) {
        const y = sy + dy
        if (y < 0 || y >= L.h) continue
        const kx = L.kmY * Math.max(0.05, L.cosLat[y])
        const rx = Math.min(L.w >> 1, Math.ceil((1.6 * r) / kx))
        for (let dx = -rx; dx <= rx; dx++) {
          const cc = y * L.w + ((((sx + dx) % L.w) + L.w) % L.w)
          if (!landL[cc]) continue
          const d = Math.hypot(dx * kx, dy * L.kmY) / r
          if (d >= 1.6) continue
          ampRb[cc] += lift * Math.exp(-2.2 * d * d)
        }
      }
    }
  }
  if (present.has(C.cordilheira)) {
    raiseMassifs(C.cordilheira, 430, 70, 190, (c, best) => {
      const size = 0.7 + 0.3 * smoothstep(15, 140, halfWidth[c])
      return peakTop * size * (best ? 1 : 0.6 + 0.28 * random())
    })
  }
  if (present.has(C.montanhas)) {
    raiseMassifs(C.montanhas, 380, 50, 140, (_c, best) =>
      (best ? 3400 : 1900 + 1100 * random()) * (0.75 + 0.25 * kappa),
    )
  }

  /* ---- 4. detalhe, na grade media ------------------------------------ */
  progress('Esculpindo o relevo')
  const M = makeGrid(W, H, Math.max(1, Math.round(W / 2048)), radiusKm)
  const sM = new SphereSampler(M.w, M.h, radiusKm)
  const detail = new Float32Array(M.w * M.h)
  const fromL = resampler(L, M.w, M.h)
  // Oitavas so ate o tamanho de ~1,5 celula: abaixo disso so daria serrilhado
  // (a resolucao cheia ganha a sua oitava fina depois).
  const octaves = (km: number) => Math.max(2, Math.min(5, Math.round(Math.log2(km / (1.5 * M.kmY))) + 1))
  const ridgeOct = octaves(RIDGE_KM)
  const billowOct = octaves(BILLOW_KM)
  // O fundo do mar so ganha a ondulacao larga, lida da grade grossa: ninguem
  // ve o detalhe fino a 4 km de fundo, e ele e mais da metade do planeta.
  const seaWave = new Float32Array(n)
  for (let y = 0; y < L.h; y++) {
    for (let x = 0; x < L.w; x++) {
      const c = y * L.w + x
      if (!waterL[c]) continue
      sL.point(x, y, FBM_KM, pt)
      seaWave[c] = ampFb[c] * fbm(noiseC, pt[0], pt[1], pt[2], 3)
    }
  }
  for (let y = 0; y < M.h; y++) {
    for (let x = 0; x < M.w; x++) {
      const aR = sample(ampRb, fromL, x, y)
      const aB = sample(ampBb, fromL, x, y)
      const aF = sample(ampFb, fromL, x, y)
      const wet = sample(seaWave, fromL, x, y)
      const dry = aB > 2 || sample(landF, fromL, x, y) > 0.01
      let v = dry ? 0 : wet
      if (aR > 2) {
        // Distorce o dominio antes das cristas: elas viram serras sinuosas,
        // nao uma grade de piramides.
        sM.point(x, y, RIDGE_KM * 2.2, pt)
        const wx = noiseB(pt[0], pt[1], pt[2])
        const wy = noiseB(pt[0] + 31.7, pt[1] - 12.3, pt[2] + 5.1)
        sM.point(x, y, RIDGE_KM, pt)
        const r = ridged(noiseA, pt[0] + 0.55 * wx, pt[1] + 0.55 * wy, pt[2], ridgeOct)
        v += aR * sample(mood, fromL, x, y) * Math.pow(r, 1.25)
      }
      if (aB > 2) {
        sM.point(x, y, BILLOW_KM, pt)
        v += aB * (billow(noiseB, pt[0], pt[1], pt[2], billowOct) - 0.3)
      }
      if (dry && aF > 2) {
        sM.point(x, y, FBM_KM, pt)
        v += aF * fbm(noiseC, pt[0], pt[1], pt[2], 3)
      }
      detail[y * M.w + x] = v
    }
  }

  /* ---- 5. resolucao cheia --------------------------------------------- */
  progress('Juntando as camadas')
  const elev = new Float32Array(W * H)
  const sF = new SphereSampler(W, H, radiusKm)
  const fullL = resampler(L, W, H)
  const fullM = resampler(M, W, H)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      const g = ground[i]
      if (g === GROUND_NONE) continue
      const b = sample(baseL, fullL, x, y)
      const d = sample(detail, fullM, x, y)
      let v = b + d
      if (g === GROUND_LAND) {
        // Uma oitava fina, proporcional ao relevo do lugar: as encostas
        // ganham textura e a planicie continua lisa.
        sF.point(x, y, FINE_KM, pt)
        v += (Math.abs(d) * 0.16 + 6) * noiseC(pt[0], pt[1], pt[2])
      }
      elev[i] = v
    }
  }

  /* ---- 6. picos, vulcoes, montes submarinos --------------------------- */
  progress('Levantando os picos')
  /** Soma uma elevacao radial (perfil `profile`) com raio em km, dando a volta em x. */
  const bump = (cx: number, cy: number, radiusKmB: number, profile: (t: number) => number) => {
    const ry = Math.ceil(radiusKmB / kmPx)
    for (let dy = -ry; dy <= ry; dy++) {
      const y = cy + dy
      if (y < 0 || y >= H) continue
      const cos = Math.max(0.05, sF.cosLat[y])
      const rx = Math.min(W >> 1, Math.ceil(radiusKmB / (kmPx * cos)))
      for (let dx = -rx; dx <= rx; dx++) {
        const dist = Math.hypot(dx * kmPx * cos, dy * kmPx)
        if (dist >= radiusKmB) continue
        const x = (((cx + dx) % W) + W) % W
        const i = y * W + x
        if (ground[i] === GROUND_NONE) continue
        elev[i] += profile(dist / radiusKmB)
      }
    }
  }
  const at = (c: number) => {
    const x = c % L.w
    const y = (c - x) / L.w
    return {
      x: Math.min(W - 1, Math.floor((x + 0.5) * L.f)),
      y: Math.min(H - 1, Math.floor((y + 0.5) * L.f)),
    }
  }
  // O cume de cada serra: se o encontro de cupula e cristas ficou abaixo do
  // alvo, o ponto mais alto perto do centro sobe ate ele, num domo largo
  // (nunca um espeto de um pixel).
  for (const s of summits) {
    const { x: sx, y: sy } = at(s.c)
    const reach = Math.max(2, Math.round((s.r * 0.6) / kmPx))
    let top = -Infinity
    let tx = sx
    let ty = sy
    for (let dy = -reach; dy <= reach; dy++) {
      const y = sy + dy
      if (y < 0 || y >= H) continue
      for (let dx = -reach; dx <= reach; dx++) {
        const x = (((sx + dx) % W) + W) % W
        const v = elev[y * W + x]
        if (ground[y * W + x] === GROUND_LAND && v > top) {
          top = v
          tx = x
          ty = y
        }
      }
    }
    const lift = s.target - top
    if (lift > 0) bump(tx, ty, Math.max(s.r * 0.45, 6 * kmPx), (t) => lift * Math.pow(1 - t * t, 2))
  }
  // Vulcao: um cone com cratera no meio de cada regiao marcada.
  if (present.has(C.vulcao)) {
    const comp = compOf.get(C.vulcao)!
    const center = new Map<number, number>()
    for (let c = 0; c < n; c++) {
      if (clsL[c] !== C.vulcao) continue
      const k = comp.label[c]
      const cur = center.get(k)
      if (cur === undefined || dIn[c] > dIn[cur]) center.set(k, c)
    }
    for (const c of center.values()) {
      const { x, y } = at(c)
      const radius = Math.max(halfWidth[c] * 1.3, cellKm(c) * 1.5, 6 * kmPx)
      const height = Math.min(5200, Math.max(1200, radius * 55)) * (0.8 + 0.3 * random())
      bump(x, y, radius, (t) => {
        const cone = height * Math.pow(1 - t, 1.6)
        return t < 0.1 ? cone - height * 0.16 * (1 - t / 0.1) : cone
      })
    }
  }
  // Montes submarinos: cones espalhados, que nunca chegam a superficie.
  if (present.has(C.montes)) {
    for (const s of sites(C.montes, () => true, 140)) {
      const { x, y } = at(s.c)
      const here = elev[y * W + x]
      const top = -(300 + 1500 * random())
      const lift = top - here
      if (lift <= 0) continue
      bump(x, y, Math.max(5 * kmPx, 40 + 50 * random()), (t) => lift * Math.pow(1 - t, 1.5))
    }
  }

  // Nada passa muito do pico escolhido: o excesso e comprimido.
  for (let i = 0; i < elev.length; i++) {
    if (elev[i] > peakTop) elev[i] = peakTop + (elev[i] - peakTop) * 0.12
  }

  /* ---- 7. vales ------------------------------------------------------- */
  carveValleys(elev, marks, ground, W, H)

  /* ---- 8. erosao ------------------------------------------------------ */
  if (settings.erosion) {
    progress('Erodindo')
    erode(elev, ground, W, H, kmPx, rng(seed ^ 0x7f4a7c15))
  }

  /* ---- 9. as regras duras --------------------------------------------- */
  progress('Acabamento')
  enforceCoast(elev, ground, marks, W, H, kmPx)
  return elev
}

/** Rebaixa o terreno ao longo das marcas de vale, mais fundo no meio do traco. */
function carveValleys(elev: Float32Array, marks: Uint16Array, ground: Uint8Array, W: number, H: number) {
  let x0 = W
  let x1 = -1
  let y0 = H
  let y1 = -1
  for (let i = 0; i < marks.length; i++) {
    if (marks[i] !== C.vale) continue
    const x = i % W
    const y = (i - x) / W
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  if (x1 < 0) return
  const pad = 4
  x0 = Math.max(0, x0 - pad)
  y0 = Math.max(0, y0 - pad)
  x1 = Math.min(W - 1, x1 + pad)
  y1 = Math.min(H - 1, y1 + pad)
  const w = x1 - x0 + 1
  const h = y1 - y0 + 1
  const m = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) if (marks[(y + y0) * W + x + x0] === C.vale) m[y * w + x] = 1
  }
  const soft = boxBlur(boxBlur(m, w, h, 2), w, h, 1)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = soft[y * w + x]
      if (k <= 0) continue
      const i = (y + y0) * W + x + x0
      if (ground[i] !== GROUND_LAND) continue
      const v = elev[i]
      const floor = Math.max(4, v * 0.08)
      elev[i] = v - (v - floor) * Math.min(1, k * 1.15) * 0.85
    }
  }
}

/**
 * Erosao: primeiro a termica (o que passa do angulo de repouso escorrega para
 * o vizinho, tirando os espetos), depois gotas de chuva que descem a encosta
 * levando sedimento e soltando onde a agua perde forca -- abre talvegues e
 * deixa os vales com fundo.
 */
function erode(elev: Float32Array, ground: Uint8Array, W: number, H: number, kmPx: number, random: () => number) {
  // Termica: o que passa de ~7 graus entre vizinhos escorrega (tira espetos;
  // num pixel de km, encosta mais ingreme que isso e rara).
  const talus = kmPx * 1000 * 0.12
  for (let y = 1; y < H - 1; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      if (ground[i] !== GROUND_LAND) continue
      const v = elev[i]
      let lowest = -1
      let drop = talus
      const l = y * W + (x === 0 ? W - 1 : x - 1)
      const r = y * W + (x === W - 1 ? 0 : x + 1)
      if (v - elev[l] > drop) {
        drop = v - elev[l]
        lowest = l
      }
      if (v - elev[r] > drop) {
        drop = v - elev[r]
        lowest = r
      }
      if (v - elev[i - W] > drop) {
        drop = v - elev[i - W]
        lowest = i - W
      }
      if (v - elev[i + W] > drop) {
        drop = v - elev[i + W]
        lowest = i + W
      }
      if (lowest >= 0) {
        const move = (drop - talus) * 0.4
        elev[i] -= move
        elev[lowest] += move
      }
    }
  }

  // Hidraulica (gotas). A altura vai em unidades de UNIT metros: com pixels
  // de ~10 km, uma encosta de serra desce algumas centenas de metros por
  // pixel -- da ~1 unidade, a escala em que os parametros de gota funcionam.
  const UNIT = 150
  let land = 0
  for (let i = 0; i < ground.length; i++) if (ground[i] === GROUND_LAND) land++
  const drops = Math.min(220_000, Math.floor(land / 24))
  const inertia = 0.05
  const capacityK = 3
  const minCap = 0.002
  const erodeK = 0.25
  const depositK = 0.3
  const evaporate = 0.035
  const gravity = 4
  const life = 32
  for (let d = 0; d < drops; d++) {
    let px = random() * (W - 2) + 1
    let py = random() * (H - 4) + 2
    if (ground[Math.floor(py) * W + Math.floor(px)] !== GROUND_LAND) continue
    let dirX = 0
    let dirY = 0
    let speed = 1
    let water = 1
    let sediment = 0
    for (let step = 0; step < life; step++) {
      const ix = Math.floor(px)
      const iy = Math.floor(py)
      if (iy < 1 || iy >= H - 2) break
      const fx = px - ix
      const fy = py - iy
      const ix1 = ix + 1 >= W ? 0 : ix + 1
      const iNW = iy * W + ix
      const iNE = iy * W + ix1
      const iSW = iNW + W
      const iSE = iNE + W
      const hNW = elev[iNW] / UNIT
      const hNE = elev[iNE] / UNIT
      const hSW = elev[iSW] / UNIT
      const hSE = elev[iSE] / UNIT
      const gx = (hNE - hNW) * (1 - fy) + (hSE - hSW) * fy
      const gy = (hSW - hNW) * (1 - fx) + (hSE - hNE) * fx
      const height = hNW * (1 - fx) * (1 - fy) + hNE * fx * (1 - fy) + hSW * (1 - fx) * fy + hSE * fx * fy
      dirX = dirX * inertia - gx * (1 - inertia)
      dirY = dirY * inertia - gy * (1 - inertia)
      const len = Math.sqrt(dirX * dirX + dirY * dirY)
      if (len < 1e-9) break
      dirX /= len
      dirY /= len
      let nx = px + dirX
      const ny = py + dirY
      if (nx < 0) nx += W
      if (nx >= W) nx -= W
      const nix = Math.floor(nx)
      const niy = Math.floor(ny)
      if (niy < 1 || niy >= H - 2) break
      const ni = niy * W + nix
      if (ground[ni] !== GROUND_LAND) break // chegou na agua: o sedimento fica
      const nfx = nx - nix
      const nfy = ny - niy
      const ni1 = niy * W + (nix + 1 >= W ? 0 : nix + 1)
      const newH =
        (elev[ni] * (1 - nfx) * (1 - nfy) +
          elev[ni1] * nfx * (1 - nfy) +
          elev[ni + W] * (1 - nfx) * nfy +
          elev[ni1 + W] * nfx * nfy) /
        UNIT
      const dh = newH - height
      const cap = Math.max(-dh * speed * water * capacityK, minCap)
      let amount: number
      if (sediment > cap || dh > 0) {
        // Solta: enche o buraco (subindo) ou o que passa da capacidade.
        const put = dh > 0 ? Math.min(dh, sediment) : (sediment - cap) * depositK
        sediment -= put
        amount = put
      } else {
        const take = Math.min((cap - sediment) * erodeK, -dh)
        sediment += take
        amount = -take
      }
      // Reparte nos quatro cantos da celula, pelo peso bilinear.
      const a = amount * UNIT
      elev[iNW] += a * (1 - fx) * (1 - fy)
      elev[iNE] += a * fx * (1 - fy)
      elev[iSW] += a * (1 - fx) * fy
      elev[iSE] += a * fx * fy
      speed = Math.sqrt(Math.max(0, speed * speed - dh * gravity))
      water *= 1 - evaporate
      px = nx
      py = ny
    }
  }
}

/**
 * As regras duras: terra fica acima do mar e o mar abaixo, sempre; montanha
 * submersa nunca fura a superficie. Perto da costa o chao desce macio ate a
 * agua -- a nao ser em montanha, que pode cair direto (falesia, fiorde).
 */
function enforceCoast(
  elev: Float32Array,
  ground: Uint8Array,
  marks: Uint16Array,
  W: number,
  H: number,
  kmPx: number,
) {
  const LIMIT = 12
  const dist = new Uint8Array(W * H).fill(255)
  const queue = new Int32Array(W * H)
  let head = 0
  let tail = 0
  // Fonte: todo pixel que encosta em pixel de outro tipo (terra x agua).
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      const g = ground[i]
      if (g === GROUND_NONE) continue
      const l = ground[y * W + (x === 0 ? W - 1 : x - 1)]
      const r = ground[y * W + (x === W - 1 ? 0 : x + 1)]
      const u = y > 0 ? ground[i - W] : g
      const d = y < H - 1 ? ground[i + W] : g
      const other = g === GROUND_LAND ? GROUND_WATER : GROUND_LAND
      if (l === other || r === other || u === other || d === other) {
        dist[i] = 1
        queue[tail++] = i
      }
    }
  }
  while (head < tail) {
    const i = queue[head++]
    const dd = dist[i]
    if (dd >= LIMIT) continue
    const x = i % W
    const y = (i - x) / W
    for (let n = 0; n < 4; n++) {
      const j = n === 0 ? y * W + (x === 0 ? W - 1 : x - 1) : n === 1 ? y * W + (x === W - 1 ? 0 : x + 1) : n === 2 ? (y > 0 ? i - W : -1) : y < H - 1 ? i + W : -1
      if (j < 0 || ground[j] !== ground[i] || dist[j] <= dd + 1) continue
      dist[j] = dd + 1
      queue[tail++] = j
    }
  }
  for (let i = 0; i < elev.length; i++) {
    const g = ground[i]
    if (g === GROUND_NONE) {
      elev[i] = 0
      continue
    }
    const d = dist[i]
    if (g === GROUND_LAND) {
      let v = elev[i]
      if (d <= LIMIT) {
        // Rampa da costa: m por km de distancia da agua.
        const slope = STEEP_COAST.has(marks[i]) ? 260 : 22
        v = Math.min(v, 2 + (d - 0.5) * kmPx * slope)
      }
      elev[i] = Math.max(1, v)
    } else {
      let v = elev[i]
      if (d <= LIMIT) v = Math.max(v, -(4 + (d - 0.5) * kmPx * 45))
      elev[i] = Math.min(-1, v)
    }
  }
}
