/**
 * O clima a partir do relevo, e a vegetacao que ele sugere.
 *
 * Tudo numa grade grossa (~1024 de largura) e lido por interpolacao:
 *  - temperatura media do ano: curva pela latitude (o eixo inclinado achata
 *    a diferenca entre equador e polos), menos 6,5 °C por km de altitude;
 *  - vento por faixa de latitude (celulas de Hadley, Ferrel e polar): alisios
 *    de leste ate 30°, ventos de oeste de 30° a 60°, polares de leste depois.
 *    Rotacao retrograda inverte o sentido;
 *  - chuva: a umidade sai do mar com o vento, chove aos poucos na terra e
 *    chove muito onde o ar sobe a serra (esfria e nao segura a agua). Do
 *    outro lado o ar desce seco: a sombra de chuva (como no Pico do Jabre,
 *    escarpa de barlavento umida e sotavento semiarido). Por cima, as faixas:
 *    zona de convergencia equatorial chuvosa, altas subtropicais secas
 *    (os desertos dos 20° a 35°), frentes dos 45° aos 60°;
 *  - drenagem: enchimento por prioridade (priority-flood) e acumulo de fluxo,
 *    pesado pela chuva -- da os rios grandes (varzea, mata ciliar) e as bacias
 *    sem saida (salar).
 *
 * A sugestao de bioma segue, em ordem: gelo; zoneamento de altitude (linha
 * das arvores, nival, paramo, campo de altitude, tundra alpina, floresta
 * nebular); vulcao; costa (mangue, restinga, dunas); alagados (pantano,
 * varzea, turfeira); drenagem em clima seco (salar, oasis, mata ciliar); e o
 * diagrama de Whittaker (temperatura x chuva) para o resto.
 */
import { BIOME_TYPES, ELEVATION_OFFSET, RELIEF_INFO, type BiomeType, type ReliefSettings } from '@valenzia/shared'
import { SphereSampler, createNoise3 } from './noise'
import { GROUND_LAND, GROUND_WATER, boxBlur, chamfer, makeGrid, resampler, sample, type Grid, type Resampler } from './relief'

/** Quanto esfria por km de subida (°C), a media da atmosfera padrao. */
export const LAPSE = 6.5

/** Temperatura media no equador ao nivel do mar (°C), num planeta como a Terra. */
const EQUATOR_T = 27
/** Diferenca equador-polo (°C) com o eixo da Terra (23°). */
const POLE_DROP = 52
/** Chuva (mm/ano) de uma costa plana com ar saturado a 15 °C, antes das faixas. */
const RAIN_SCALE = 1100

/** Lado da serra em relacao ao vento. */
export const SIDE_NONE = 0
export const SIDE_WINDWARD = 1
export const SIDE_LEEWARD = 2

export interface ClimateInput {
  width: number
  height: number
  radiusKm: number
  axialTilt: number
  retrograde: boolean
  ground: Uint8Array
  marks: Uint16Array
  /** Altitude em metros (a saida de generateElevation). */
  elevation: Float32Array
  settings: ReliefSettings
}

/** O clima em grade grossa: o que vai do worker para a tela. */
export interface ClimateData {
  W: number
  H: number
  radiusKm: number
  /** Largura e altura da grade, e pixels por celula. */
  w: number
  h: number
  f: number
  /** °C ao nivel do mar, por celula. */
  seaTemp: Float32Array
  /** mm por ano, por celula. */
  rain: Float32Array
  /** Vento por linha: leste (+) e norte (+), de 0 a 1. */
  windU: Float32Array
  windV: Float32Array
  /** SIDE_* por celula. */
  side: Uint8Array
  /** Agua que passa pela celula (km² x m de chuva por ano). */
  flow: Float32Array
  /** Profundidade da bacia sem saida (m) -- 0 onde a agua escoa. */
  basin: Float32Array
  /** km ate a agua mais proxima (na terra). */
  coast: Float32Array
  /** km que o vento andou sobre terra desde o mar (continentalidade). */
  inland: Float32Array
}

/* --------------------------------------------------------- temperatura */

/** Temperatura ao nivel do mar na latitude (graus), pelo eixo e pelo ajuste. */
export function seaLevelTemperature(latDeg: number, axialTilt: number, offset: number): number {
  const tilt = axialTilt > 90 ? 180 - axialTilt : axialTilt
  // Eixo deitado espalha o sol pelo ano: polos menos frios (Urano). Eixo em
  // pe concentra no equador.
  const drop =
    POLE_DROP * (tilt <= 23 ? 1 + (0.15 * (23 - tilt)) / 23 : 1 - 0.65 * Math.min(1, (tilt - 23) / 67))
  return offset + EQUATOR_T - drop * (1 - Math.cos((Math.abs(latDeg) * Math.PI) / 180))
}

/**
 * Vento por latitude: [leste, norte]. Alisios de leste (0-30°) correndo para
 * o equador, de oeste (30-60°) para o polo, polares de leste (60-90°).
 * Calmaria nas divisas (0°, 30°, 60°).
 */
export function windAtLatitude(latDeg: number, retrograde: boolean): [number, number] {
  const s = Math.sin((Math.PI * Math.abs(latDeg)) / 30)
  const u = retrograde ? s : -s
  const toPole = -0.35 * s
  return [u, latDeg >= 0 ? toPole : -toPole]
}

/**
 * As faixas de chuva: ZCIT (equador, ~±10° com as estacoes) chuvosa, altas
 * subtropicais (~26°) secas, frentes polares (~50°) chuvosas, polos secos.
 */
export function rainBelt(latDeg: number): number {
  const a = Math.abs(latDeg)
  return (
    0.24 +
    1.35 * Math.exp(-((a / 14) ** 2)) +
    0.9 * Math.exp(-(((a - 50) / 16) ** 2)) -
    0.14 * Math.exp(-(((a - 26) / 7) ** 2))
  )
}

/** Quanto vapor o ar segura (relativo a 15 °C): Clausius-Clapeyron, suavizada. */
function capacity(t: number): number {
  return Math.exp(0.045 * (t - 15))
}

/* --------------------------------------------------------------- o clima */

export type Progress = (step: string) => void

export function computeClimate(input: ClimateInput, progress: Progress = () => {}): ClimateData {
  const { width: W, height: H, radiusKm, ground, elevation, settings } = input
  progress('Calculando o clima')
  const G = makeGrid(W, H, Math.max(1, Math.round(W / 1024)), radiusKm)
  const { w, h } = G
  const n = w * h

  // Media da altitude e o que cada celula e (terra ou agua).
  const elevL = new Float32Array(n)
  const land = new Uint8Array(n)
  const water = new Uint8Array(n)
  {
    const sum = new Float64Array(n)
    const cnt = new Uint32Array(n)
    const landN = new Uint32Array(n)
    const waterN = new Uint32Array(n)
    for (let y = 0; y < H; y++) {
      const cy = Math.min(h - 1, Math.floor(y / G.f))
      for (let x = 0; x < W; x++) {
        const i = y * W + x
        const g = ground[i]
        if (g !== GROUND_LAND && g !== GROUND_WATER) continue
        const c = cy * w + Math.min(w - 1, Math.floor(x / G.f))
        sum[c] += elevation[i]
        cnt[c]++
        if (g === GROUND_LAND) landN[c]++
        else waterN[c]++
      }
    }
    for (let c = 0; c < n; c++) {
      if (cnt[c] === 0) continue
      elevL[c] = sum[c] / cnt[c]
      if (landN[c] > 0 && landN[c] >= waterN[c]) land[c] = 1
      else water[c] = 1
    }
  }

  // Temperatura e vento por linha.
  const rowLat = new Float64Array(h)
  const rowT = new Float32Array(h)
  const windU = new Float32Array(h)
  const windV = new Float32Array(h)
  for (let y = 0; y < h; y++) {
    const lat = 90 - ((y + 0.5) / h) * 180
    rowLat[y] = lat
    rowT[y] = seaLevelTemperature(lat, input.axialTilt, settings.temperature)
    const [u, v] = windAtLatitude(lat, input.retrograde)
    windU[y] = u
    windV[y] = v
  }
  const seaTemp = new Float32Array(n)
  for (let y = 0; y < h; y++) seaTemp.fill(rowT[y], y * w, (y + 1) * w)

  const coast = chamfer(water, G)

  /* ---- umidade levada pelo vento ---------------------------------------- */
  // Cada linha e percorrida no sentido do vento (o vento e quase todo zonal),
  // duas voltas para nao ter emenda: a segunda grava.
  const rain = new Float32Array(n)
  const side = new Uint8Array(n)
  const inland = new Float32Array(n)
  for (let y = 0; y < h; y++) {
    const u = windU[y]
    const dir = u >= 0 ? 1 : -1
    const cellKm = G.kmY * G.cosLat[y]
    const evap = 1 - Math.exp(-cellKm / 250)
    // Chuva de base: ~1/1000 km da umidade cai; a vegetacao devolve mais da
    // metade (evapotranspiracao), entao o ar so seca de vez a ~2.500 km do mar.
    const rate = 1 - Math.exp(-cellKm / 1000)
    const recycle = 0.58
    const toMm = RAIN_SCALE / rate
    const calm = Math.abs(u) < 0.12
    const row = y * w
    let start = 0
    while (start < w && !water[row + start]) start++
    if (start === w) start = 0
    const tSea = rowT[y]
    let moist = water[row + start] ? capacity(tSea) : 0.5 * capacity(tSea)
    let ridge = 0
    let fetch = 0
    let prevElev = elevL[row + start]
    for (let k = 0; k < 2 * w; k++) {
      const x = (((start + dir * k) % w) + w) % w
      const c = row + x
      const e = elevL[c]
      let r: number
      if (!land[c]) {
        moist += (capacity(tSea) - moist) * evap
        r = moist * rate * 0.6
        fetch = 0
        ridge = Math.max(0, ridge - 8 * cellKm)
      } else {
        const capHere = capacity(tSea - (LAPSE * Math.max(0, e)) / 1000)
        const base = moist * rate
        moist -= base
        // Subindo a serra o ar esfria: o que passa da capacidade vira chuva
        // (a chuva orografica). Descendo, aquece e seca (sombra de chuva).
        const excess = Math.max(0, moist - capHere)
        const oro = excess * 0.6
        moist -= oro
        r = base + oro
        moist += r * recycle
        fetch += cellKm
        ridge = Math.max(e, ridge - 5 * cellKm)
        if (k >= w && !calm) {
          if (ridge - e > 700 && moist < 0.55 * capHere) side[c] = SIDE_LEEWARD
          else if (e - prevElev > 25) side[c] = SIDE_WINDWARD
        }
      }
      if (k >= w) {
        rain[c] = r * toMm
        inland[c] = fetch
      }
      prevElev = e
    }
  }
  // Barlavento tambem e o pe da serra: a frente sobe nos proximos ~3 passos.
  for (let y = 0; y < h; y++) {
    if (Math.abs(windU[y]) < 0.12) continue
    const dir = windU[y] >= 0 ? 1 : -1
    const row = y * w
    for (let x = 0; x < w; x++) {
      const c = row + x
      if (!land[c] || side[c]) continue
      let ahead = elevL[c]
      for (let s = 1; s <= 3; s++) ahead = Math.max(ahead, elevL[row + ((((x + dir * s) % w) + w) % w)])
      if (ahead - elevL[c] > 300) side[c] = SIDE_WINDWARD
    }
  }

  // O vento nao e so zonal: frentes, monções e brisas trazem umidade de
  // qualquer costa. Um piso que cai com a distancia ao mar mais proximo -- a
  // sombra de chuva continua (o piso e baixo), mas o interior nao vira todo
  // deserto.
  for (let y = 0; y < h; y++) {
    const capSea = capacity(rowT[y])
    for (let x = 0; x < w; x++) {
      const c = y * w + x
      if (!land[c]) continue
      const capHere = capacity(rowT[y] - (LAPSE * Math.max(0, elevL[c])) / 1000)
      const floor = RAIN_SCALE * 0.5 * Math.min(capSea, capHere) * Math.exp(-coast[c] / 2500)
      if (rain[c] < floor) rain[c] = floor
    }
  }
  // Faixas de latitude e o ajuste de chuva; suaviza as quinas da grade.
  for (let y = 0; y < h; y++) {
    const belt = rainBelt(rowLat[y]) * settings.rain
    for (let x = 0; x < w; x++) rain[y * w + x] *= belt
  }
  const rainSmooth = boxBlur(boxBlur(rain, w, h, 1), w, h, 1)

  /* ---- drenagem --------------------------------------------------------- */
  progress('Seguindo os rios')
  const { flow, basin } = drainage(G, elevL, land, rainSmooth)

  return {
    W,
    H,
    radiusKm,
    w,
    h,
    f: G.f,
    seaTemp,
    rain: rainSmooth,
    windU,
    windV,
    side,
    flow,
    basin,
    coast,
    inland,
  }
}

/**
 * Enchimento por prioridade: a partir da costa, sempre a celula mais baixa
 * da borda primeiro. Quem descobre a vizinha e para onde ela escoa; depressao
 * vira lago cheio (bacia sem saida). Depois o fluxo desce pela arvore.
 */
function drainage(
  G: Grid,
  elev: Float32Array,
  land: Uint8Array,
  rain: Float32Array,
): { flow: Float32Array; basin: Float32Array } {
  const { w, h } = G
  const n = w * h
  const filled = new Float32Array(n)
  const recv = new Int32Array(n).fill(-1)
  const seen = new Uint8Array(n)
  const order = new Int32Array(n)
  let ordered = 0
  const heap = new MinHeap(n)
  const nb = (c: number, out: Int32Array): number => {
    const x = c % w
    const y = (c - x) / w
    let k = 0
    out[k++] = y * w + (x === 0 ? w - 1 : x - 1)
    out[k++] = y * w + (x === w - 1 ? 0 : x + 1)
    if (y > 0) out[k++] = c - w
    if (y < h - 1) out[k++] = c + w
    return k
  }
  const ns = new Int32Array(4)
  for (let c = 0; c < n; c++) {
    if (!land[c]) continue
    const k = nb(c, ns)
    for (let j = 0; j < k; j++) {
      if (!land[ns[j]]) {
        seen[c] = 1
        filled[c] = elev[c]
        heap.push(c, elev[c])
        break
      }
    }
  }
  if (heap.size === 0) {
    // Terra sem mar nenhum: escoa para o ponto mais baixo.
    let low = -1
    for (let c = 0; c < n; c++) if (land[c] && (low < 0 || elev[c] < elev[low])) low = c
    if (low >= 0) {
      seen[low] = 1
      filled[low] = elev[low]
      heap.push(low, elev[low])
    }
  }
  while (heap.size > 0) {
    const c = heap.pop()
    order[ordered++] = c
    const k = nb(c, ns)
    for (let j = 0; j < k; j++) {
      const m = ns[j]
      if (seen[m] || !land[m]) continue
      seen[m] = 1
      filled[m] = Math.max(elev[m], filled[c] + 0.01)
      recv[m] = c
      heap.push(m, filled[m])
    }
  }
  const flow = new Float32Array(n)
  for (let c = 0; c < n; c++) {
    if (!land[c]) continue
    const y = Math.floor(c / w)
    flow[c] = (rain[c] / 1000) * G.kmY * G.kmY * G.cosLat[y]
  }
  for (let k = ordered - 1; k >= 0; k--) {
    const c = order[k]
    const r = recv[c]
    if (r >= 0) flow[r] += flow[c]
  }
  const basin = new Float32Array(n)
  for (let c = 0; c < n; c++) if (land[c]) basin[c] = Math.max(0, filled[c] - elev[c])
  return { flow, basin }
}

/** Fila de prioridade minima, em arrays tipados. */
class MinHeap {
  private items: Int32Array
  private keys: Float32Array
  size = 0
  constructor(capacity: number) {
    this.items = new Int32Array(capacity)
    this.keys = new Float32Array(capacity)
  }
  push(item: number, key: number) {
    let i = this.size++
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.keys[p] <= key) break
      this.items[i] = this.items[p]
      this.keys[i] = this.keys[p]
      i = p
    }
    this.items[i] = item
    this.keys[i] = key
  }
  pop(): number {
    const top = this.items[0]
    const last = --this.size
    const item = this.items[last]
    const key = this.keys[last]
    let i = 0
    for (;;) {
      let child = 2 * i + 1
      if (child >= last) break
      if (child + 1 < last && this.keys[child + 1] < this.keys[child]) child++
      if (this.keys[child] >= key) break
      this.items[i] = this.items[child]
      this.keys[i] = this.keys[child]
      i = child
    }
    this.items[i] = item
    this.keys[i] = key
    return top
  }
}

/* ------------------------------------------------------- leitura na tela */

/** O clima na tela: le a grade grossa por interpolacao e a altitude cheia. */
export class ClimateGrid {
  private readonly rs: Resampler
  constructor(
    readonly data: ClimateData,
    readonly elevation: Uint16Array | null,
  ) {
    this.rs = resampler(makeGrid(data.W, data.H, data.W / data.w, data.radiusKm), data.W, data.H)
  }

  private cell(x: number, y: number) {
    const { w, h, f } = this.data
    return Math.min(h - 1, Math.floor(y / f)) * w + Math.min(w - 1, Math.floor(x / f))
  }

  /** Altitude (m) do pixel; 0 sem altitude gerada. */
  heightAt(x: number, y: number): number {
    return this.elevation ? this.elevation[y * this.data.W + x] - ELEVATION_OFFSET : 0
  }

  /** °C, media do ano. */
  temperatureAt(x: number, y: number): number {
    const t = sample(this.data.seaTemp, this.rs, x, y)
    return t - (LAPSE * Math.max(0, this.heightAt(x, y))) / 1000
  }

  /** mm por ano. */
  rainAt(x: number, y: number): number {
    return Math.max(0, sample(this.data.rain, this.rs, x, y))
  }

  /** [leste, norte], de 0 a 1. */
  windAt(_x: number, y: number): [number, number] {
    const row = Math.min(this.data.h - 1, Math.floor(y / this.data.f))
    return [this.data.windU[row], this.data.windV[row]]
  }

  sideAt(x: number, y: number): number {
    return this.data.side[this.cell(x, y)]
  }

  flowAt(x: number, y: number): number {
    return this.data.flow[this.cell(x, y)]
  }
}

/** "a barlavento", "a sotavento" ou nada. */
export function sideLabel(side: number): string | null {
  return side === SIDE_WINDWARD ? 'barlavento' : side === SIDE_LEEWARD ? 'sotavento' : null
}

/* ---------------------------------------------------------------- biomas */

/** Agua que define um rio de mata ciliar e um rio grande (km² x m/ano). */
const RIVER = 18_000
const BIG_RIVER = 350_000

/** O que a regra de bioma le de cada pixel. */
export interface BiomePoint {
  /** °C no lugar e ao nivel do mar na mesma latitude. */
  t: number
  t0: number
  /** mm/ano. */
  rain: number
  /** m. */
  height: number
  absLat: number
  /** Declividade em m por km. */
  slope: number
  coastKm: number
  flow: number
  basin: number
  side: number
  /** Altura acima (+) ou abaixo (-) da media em volta (m): crista ou vale. */
  tpi: number
  /** Ar maritimo: vento do mar a menos de ~500 km. */
  maritime: boolean
  /** Ruido de -1 a 1 para manchas (campos de dunas, mangue x restinga). */
  patch: number
  /** Codigo da marca de relevo do pixel. */
  mark: number
}

const MARK_BAIXADA = RELIEF_INFO.baixada.code
const MARK_VULCAO = RELIEF_INFO.vulcao.code
const MARK_VALE = RELIEF_INFO.vale.code

/** A regra: de clima e relevo para bioma. Pura, para testar com uma tabela. */
export function classifyBiome(p: BiomePoint): BiomeType {
  const { t, rain: P, height: hgt } = p
  const tropical = p.t0 >= 20
  const flat = p.slope < 4

  if (t < -16) return 'geleira'

  // Zoneamento de altitude. A linha das arvores fica onde a media do ano
  // passa de ~2 °C nos tropicos (3.800 m no equador) e ~0 °C fora deles.
  if (hgt > 600) {
    const tree = tropical ? 2 : p.t0 >= 8 ? 0 : -3
    if (t < -5) return 'nival'
    if (t < tree) return tropical ? (P >= 900 ? 'paramo' : 'campo-altitude') : 'tundra-alpina'
    if (tropical && hgt > 1800 && p.tpi > 150) return 'campo-altitude'
    // Mata de neblina: encosta alta e umida, abaixo da linha das arvores, na
    // face que recebe o vento (os brejos de altitude do Jabre, acima de 600 m).
    if (p.absLat < 35 && t < tree + 17 && hgt > 1000 && P >= 1400 && p.side !== SIDE_LEEWARD) {
      return 'floresta-nebular'
    }
  }

  if (p.mark === MARK_VULCAO && hgt > 400) return 'vulcanico'

  // Costa baixa.
  if (p.coastKm < 14 && hgt < 40 && p.slope < 25) {
    if (P < 350) return t >= 8 ? 'dunas' : 'deserto-frio'
    if (t >= 20 && P >= 1000 && hgt < 12 && (p.flow > RIVER || p.mark === MARK_BAIXADA || p.patch > 0)) {
      return 'mangue'
    }
    if (t >= 12 && P >= 700 && p.coastKm < 8) return 'restinga'
  }

  // Alagados: baixo, plano e umido, ou a marca de baixada.
  const lowland = p.mark === MARK_BAIXADA
    ? P >= 450
    : flat && hgt < 120 && P >= 700 && (p.flow > BIG_RIVER || p.basin > 3 || p.tpi < -60)
  if (lowland) {
    if (t >= 18) return p.flow > BIG_RIVER ? 'varzea' : 'pantano'
    if (t >= 3) return 'pantano'
    return 'turfeira'
  }
  if (t < 4 && t >= -7 && P >= 600 && flat && hgt < 500 && p.basin > 2) return 'turfeira'

  // Drenagem em clima seco.
  if (P < 300 && p.basin > 60 && flat) return 'salar'
  if (P < 250 && p.flow > RIVER && t >= 10) return 'oasis'
  if (P >= 350 && P < 1500 && t >= 5 && (p.flow > RIVER || (p.mark === MARK_VALE && p.tpi < 0))) {
    return 'mata-ciliar'
  }

  // Whittaker.
  if (t >= 20) {
    if (P < 250) return p.patch > 0.35 && p.slope < 15 ? 'dunas' : 'deserto'
    if (P < 650) return 'mata-seca'
    if (P < 1200) return hgt > 400 ? 'cerrado' : 'savana'
    if (P < 1800) return hgt > 500 && P < 1500 ? 'cerrado' : 'floresta-estacional'
    return 'selva'
  }
  if (t >= 8) {
    if (P < 200) return t >= 14 && p.patch > 0.4 ? 'dunas' : 'deserto'
    if (P < 450) return 'estepe'
    // Mediterraneo: 30-44°, ar do mar, verao seco das altas subtropicais.
    if (p.absLat >= 28 && p.absLat <= 44 && p.maritime && P < 1000) return 'mediterraneo'
    if (P < 750) return 'pradaria'
    if (P < 2000) return hgt > 700 && t < 15 ? 'coniferas' : 'floresta'
    return 'floresta-pluvial'
  }
  if (t >= 2) {
    if (P < 250) return 'deserto-frio'
    if (P < 450) return 'estepe'
    if (P >= 1800 && p.maritime) return 'floresta-pluvial'
    return t < 5 || hgt > 600 ? 'coniferas' : 'floresta'
  }
  if (t >= -7) return P < 200 ? 'deserto-frio' : 'taiga'
  return P < 120 ? 'deserto-frio' : 'tundra'
}

/** Indice + 1 de cada bioma em BIOME_TYPES (0 = nada). */
export const BIOME_INDEX: Record<BiomeType, number> = Object.fromEntries(
  BIOME_TYPES.map((t, i) => [t, i + 1]),
) as Record<BiomeType, number>

/**
 * A sugestao de bioma de cada pixel de terra (indice + 1 em BIOME_TYPES), ja
 * limpa: sem pixel solto nem mancha pequena.
 */
export function suggestBiomes(input: ClimateInput, data: ClimateData, progress: Progress = () => {}): Uint8Array {
  progress('Sugerindo biomas')
  const { width: W, height: H, radiusKm, ground, marks, elevation } = input
  const rs = resampler(makeGrid(W, H, data.W / data.w, radiusKm), W, H)
  const { w, f } = data
  // Media da altitude em volta (~5 celulas): crista e vale (TPI).
  const elevL = new Float32Array(data.w * data.h)
  {
    const cnt = new Uint32Array(elevL.length)
    for (let y = 0; y < H; y++) {
      const cy = Math.min(data.h - 1, Math.floor(y / f))
      for (let x = 0; x < W; x++) {
        const i = y * W + x
        if (ground[i] !== GROUND_LAND && ground[i] !== GROUND_WATER) continue
        const c = cy * w + Math.min(w - 1, Math.floor(x / f))
        elevL[c] += Math.max(0, elevation[i])
        cnt[c]++
      }
    }
    for (let c = 0; c < elevL.length; c++) if (cnt[c]) elevL[c] /= cnt[c]
  }
  const around = boxBlur(boxBlur(elevL, data.w, data.h, 2), data.w, data.h, 2)

  const kmPx = (Math.PI * radiusKm) / H
  const sampler = new SphereSampler(W, H, radiusKm)
  const noise = createNoise3((input.settings.seed ^ 0x6a09e667) >>> 0)
  const pt = new Float64Array(3)
  const out = new Uint8Array(W * H)
  const p: BiomePoint = {
    t: 0,
    t0: 0,
    rain: 0,
    height: 0,
    absLat: 0,
    slope: 0,
    coastKm: 0,
    flow: 0,
    basin: 0,
    side: 0,
    tpi: 0,
    maritime: false,
    patch: 0,
    mark: 0,
  }
  for (let y = 0; y < H; y++) {
    const cy = Math.min(data.h - 1, Math.floor(y / f))
    const lat = 90 - ((y + 0.5) / H) * 180
    const kmX = kmPx * Math.max(0.05, sampler.cosLat[y])
    p.absLat = Math.abs(lat)
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      if (ground[i] !== GROUND_LAND) continue
      const c = cy * w + Math.min(w - 1, Math.floor(x / f))
      const e = elevation[i]
      const l = elevation[y * W + (x === 0 ? W - 1 : x - 1)]
      const r = elevation[y * W + (x === W - 1 ? 0 : x + 1)]
      const u = y > 0 ? elevation[i - W] : e
      const d = y < H - 1 ? elevation[i + W] : e
      p.t0 = sample(data.seaTemp, rs, x, y)
      p.height = e
      p.t = p.t0 - (LAPSE * Math.max(0, e)) / 1000
      p.rain = Math.max(0, sample(data.rain, rs, x, y))
      p.slope = Math.max(Math.abs(r - l) / (2 * kmX), Math.abs(d - u) / (2 * kmPx))
      p.coastKm = sample(data.coast, rs, x, y)
      p.flow = data.flow[c]
      p.basin = data.basin[c]
      p.side = data.side[c]
      p.tpi = e - sample(around, rs, x, y)
      p.maritime = data.inland[c] < 500
      p.mark = marks[i]
      if (p.rain < 400 || p.coastKm < 14) {
        sampler.point(x, y, 260, pt)
        p.patch = noise(pt[0], pt[1], pt[2])
      } else p.patch = 0
      out[i] = BIOME_INDEX[classifyBiome(p)]
    }
  }
  progress('Limpando as manchas')
  modeFilter(out, W, H, 2)
  absorbSpecks(out, W, H, Math.max(48, Math.round((W * H) / 14000)))
  return out
}

/** Moda 3x3: cada pixel vira o tipo mais comum em volta (tira serrilhado e pontos). */
export function modeFilter(a: Uint8Array, W: number, H: number, passes: number): void {
  const vals = new Uint8Array(9)
  const cnts = new Uint8Array(9)
  for (let p = 0; p < passes; p++) {
    const src = a.slice()
    for (let y = 1; y < H - 1; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x
        const v = src[i]
        if (v === 0) continue
        const xl = x === 0 ? W - 1 : x - 1
        const xr = x === W - 1 ? 0 : x + 1
        if (src[y * W + xl] === v && src[y * W + xr] === v && src[i - W] === v && src[i + W] === v) continue
        let k = 0
        for (let n = 0; n < 9; n++) {
          const row = (y + ((n / 3) | 0) - 1) * W
          const col = n % 3 === 0 ? xl : n % 3 === 1 ? x : xr
          const q = src[row + col]
          if (q === 0) continue
          let m = 0
          while (m < k && vals[m] !== q) m++
          if (m === k) {
            vals[k] = q
            cnts[k++] = 0
          }
          cnts[m]++
        }
        let best = v
        let bestN = 0
        for (let m = 0; m < k; m++) {
          if (cnts[m] > bestN || (cnts[m] === bestN && vals[m] === v)) {
            best = vals[m]
            bestN = cnts[m]
          }
        }
        a[i] = best
      }
    }
  }
}

/**
 * Manchas de um tipo so menores que `minPx` viram o tipo vizinho mais comum
 * -- a sugestao nao vira confete de areas minusculas.
 */
export function absorbSpecks(a: Uint8Array, W: number, H: number, minPx: number): void {
  const seen = new Uint8Array(W * H)
  const list = new Int32Array(W * H)
  const around = new Uint32Array(256)
  for (let s = 0; s < a.length; s++) {
    const v = a[s]
    if (v === 0 || seen[s]) continue
    let head = 0
    let tail = 0
    list[tail++] = s
    seen[s] = 1
    let big = false
    while (head < tail) {
      const i = list[head++]
      const x = i % W
      const y = (i - x) / W
      for (let n = 0; n < 4; n++) {
        const j = n === 0 ? y * W + (x === 0 ? W - 1 : x - 1) : n === 1 ? y * W + (x === W - 1 ? 0 : x + 1) : n === 2 ? (y > 0 ? i - W : -1) : y < H - 1 ? i + W : -1
        if (j < 0 || seen[j] || a[j] !== v) continue
        seen[j] = 1
        list[tail++] = j
      }
      if (tail >= minPx) big = true
    }
    if (big) continue
    // Pequena: conta os vizinhos de outro tipo (sem agua).
    around.fill(0)
    for (let k = 0; k < tail; k++) {
      const i = list[k]
      const x = i % W
      const y = (i - x) / W
      for (let n = 0; n < 4; n++) {
        const j = n === 0 ? y * W + (x === 0 ? W - 1 : x - 1) : n === 1 ? y * W + (x === W - 1 ? 0 : x + 1) : n === 2 ? (y > 0 ? i - W : -1) : y < H - 1 ? i + W : -1
        if (j < 0) continue
        const q = a[j]
        if (q !== 0 && q !== v) around[q]++
      }
    }
    let best = 0
    for (let q = 1; q < 256; q++) if (around[q] > around[best]) best = q
    if (best === 0 || around[best] === 0) continue
    for (let k = 0; k < tail; k++) a[list[k]] = best
  }
}

/** Uma linha sobre o clima do lugar, para o hover e a ficha do ponto. */
export function describeClimate(climate: ClimateGrid, x: number, y: number): string {
  const t = climate.temperatureAt(x, y)
  const r = climate.rainAt(x, y)
  const h = climate.heightAt(x, y)
  const parts = [
    (h >= 0 ? Math.round(h).toLocaleString('pt-BR') + ' m' : Math.round(-h).toLocaleString('pt-BR') + ' m de fundo'),
    t.toLocaleString('pt-BR', { maximumFractionDigits: 0 }) + ' °C',
  ]
  if (h >= 0) {
    parts.push(Math.round(r / 10) * 10 + ' mm/ano')
    const side = sideLabel(climate.sideAt(x, y))
    if (side) parts.push(side)
  }
  return parts.join(' · ')
}

/**
 * O lugar numa frase, para a ficha do ponto: "Planalto a 1.100 m, a
 * sotavento: fresco e seco (12 °C, 600 mm/ano)". `mark` e a marca de relevo
 * do pixel (o nome da classe), se houver.
 */
export function describePlace(climate: ClimateGrid, x: number, y: number, mark: string | null): string {
  const h = climate.heightAt(x, y)
  const t = climate.temperatureAt(x, y)
  const fmt = (v: number) => Math.round(v).toLocaleString('pt-BR')
  if (h < 0) return 'No mar, ' + fmt(-h) + ' m de fundo; agua a ' + fmt(t) + ' °C na superficie'
  const r = climate.rainAt(x, y)
  const kind =
    mark ??
    (h < 120 ? 'Planicie' : h < 500 ? 'Terras baixas' : h < 1200 ? 'Planalto' : h < 2800 ? 'Serra' : 'Alta montanha')
  const side = climate.sideAt(x, y)
  const where =
    side === SIDE_WINDWARD
      ? ', a barlavento (o vento sobe a encosta e chove)'
      : side === SIDE_LEEWARD
        ? ', a sotavento (sombra de chuva)'
        : ''
  return (
    kind + ' a ' + fmt(h) + ' m' + where + ': ' + climateWords(t, r) + ' (' + fmt(t) + ' °C, ' + fmt(Math.round(r / 10) * 10) + ' mm/ano)'
  )
}

/** Uma frase do tipo de clima (para a ficha): "quente e umido", "frio e seco". */
export function climateWords(t: number, rain: number): string {
  const temp = t >= 24 ? 'quente' : t >= 16 ? 'ameno' : t >= 6 ? 'fresco' : t >= -5 ? 'frio' : 'gelado'
  const wet = rain >= 2000 ? 'muito umido' : rain >= 1000 ? 'umido' : rain >= 500 ? 'meio seco' : rain >= 250 ? 'seco' : 'arido'
  return temp + ' e ' + wet
}
