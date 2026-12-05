import { HYDRO_INFO, PHASE_BIT, type HydroType, type Territory } from '@valenzia/shared'
import type { MapBase } from './layers'

/**
 * Hidrografia automatica (experimental): descobrir, pela forma da agua
 * pintada, que corpo d'agua cada mar e -- e catalogar sozinho a agua isolada.
 *
 * Duas pecas:
 * - planStructure: a agua isolada (fora do oceano mundial) vira mar sozinha;
 *   o lago que cresceu leva a agua nova; lagos automaticos que se juntaram
 *   viram um so.
 * - classifySeas: mede cada mar (area, costa, bocas, largura) e da o tipo.
 *
 * Tudo aqui so calcula; quem pinta e grava e o editor.
 */

/* ------------------------------------------------------------ limiares */

/** Agua com menos pixels que isso e ruido de pincel: nao vira nada. */
export const MIN_PX = 4
/** O maior corpo conexo so e "o oceano" se cobrir ao menos isto do planeta. */
const OCEAN_FRACTION = 0.03
/** Frações da area do planeta (os limites acompanham o tamanho do corpo). */
const CLOSED_SEA = 5e-4
const BIG = 5e-4
const GULF = 1e-4
const LAKE = 1e-5
const COVE = 1e-5
/** Boca / raiz da area: abaixo disso a entrada e um gargalo. */
const NARROW_MOUTH = 0.15
const WIDE_MOUTH = 0.45
/** Rio: largura media de ate tantos pixels, bem comprido. */
const RIVER_WIDTH_PX = 1.6
const RIVER_ELONGATION = 5
const RIVER_MIN_PX = 8
const FJORD_ELONGATION = 3
/** Estreito e passagem: maior que isso (o canal de Mocambique tem ~3e-3) ja e mar. */
const STRAIT_MAX = 3e-3

/* ------------------------------------------------------------- medidas */

export interface Mouth {
  /** Comprimento da boca, em km. */
  km: number
  /** Centro da boca, em pixels (x pode passar da emenda). */
  cx: number
  cy: number
}

export interface HydroFeatures {
  px: number
  km2: number
  /** Fracao da area do planeta. */
  fraction: number
  coastKm: number
  mouths: Mouth[]
  mouthKm: number
  /** Largura media (2 * area / perimetro), em km. */
  widthKm: number
  /** Perimetro^2 / (4 pi area): 1 num circulo, cresce com o alongamento. */
  elongation: number
  /** Tamanho de um pixel no sentido norte-sul, em km. */
  pixelKm: number
  /** Distancia entre as duas maiores bocas, em km (0 com menos de duas). */
  mouthSpreadKm: number
  /** Comprimento (maior caminho por dentro) e largura media, em pixels; 0 em formas grandes. */
  lengthPx: number
  widthPx: number
}

/** Acima disso a forma nao tem como ser rio: nem mede o comprimento. */
const SHAPE_MAX_PX = 20000

interface Geometry {
  width: number
  height: number
  radiusKm: number
}

function kmY(g: Geometry): number {
  return (Math.PI * g.radiusKm) / g.height
}

/** Largura (leste-oeste) de um pixel na latitude da fronteira de linha `yEdge`. */
function kmXAtEdge(g: Geometry, yEdge: number): number {
  const lat = Math.PI / 2 - (yEdge / g.height) * Math.PI
  return ((2 * Math.PI * g.radiusKm) / g.width) * Math.cos(lat)
}

function kmXAtRow(g: Geometry, y: number): number {
  return kmXAtEdge(g, y + 0.5)
}

/** Area (km2) de um pixel em cada linha. */
function rowAreas(g: Geometry): Float64Array {
  const out = new Float64Array(g.height)
  const k = (2 * Math.PI * g.radiusKm * g.radiusKm) / g.width
  for (let y = 0; y < g.height; y++) {
    const a = Math.PI / 2 - (y / g.height) * Math.PI
    const b = Math.PI / 2 - ((y + 1) / g.height) * Math.PI
    out[y] = k * (Math.sin(a) - Math.sin(b))
  }
  return out
}

/**
 * Mede uma regiao de agua: os pixels `pix`, com `inside` dizendo quem e da
 * regiao e `liquid` quem e agua. Agua de fora encostada e boca; o resto e costa.
 */
export function regionFeatures(
  pix: ArrayLike<number>,
  inside: (i: number) => boolean,
  liquid: (i: number) => boolean,
  g: Geometry,
  rows?: Float64Array,
): HydroFeatures {
  const { width: W, height: H } = g
  const area = rows ?? rowAreas(g)
  const ky = kmY(g)
  let km2 = 0
  let coastKm = 0
  const mouthLen = new Map<number, number>()
  const edge = (q: number, len: number) => {
    if (inside(q)) return
    if (liquid(q)) mouthLen.set(q, (mouthLen.get(q) ?? 0) + len)
    else coastKm += len
  }
  for (let k = 0; k < pix.length; k++) {
    const p = pix[k]
    const x = p % W
    const y = (p - x) / W
    km2 += area[y]
    const row = y * W
    edge(row + (x + 1 === W ? 0 : x + 1), ky)
    edge(row + (x === 0 ? W - 1 : x - 1), ky)
    if (y > 0) edge(p - W, kmXAtEdge(g, y))
    if (y < H - 1) edge(p + W, kmXAtEdge(g, y + 1))
  }

  // Bocas: os pixels de agua de fora, agrupados por vizinhanca (8, com a emenda).
  const mouths: Mouth[] = []
  const seen = new Set<number>()
  for (const start of mouthLen.keys()) {
    if (seen.has(start)) continue
    seen.add(start)
    const stack = [start]
    const x0 = start % W
    let km = 0
    let sx = 0
    let sy = 0
    let n = 0
    while (stack.length) {
      const q = stack.pop()!
      const qx = q % W
      const qy = (q - qx) / W
      km += mouthLen.get(q)!
      // x desdobrado em volta do primeiro pixel, para a media nao quebrar na emenda.
      sx += x0 + ((((qx - x0 + W / 2) % W) + W) % W) - W / 2
      sy += qy
      n++
      for (let dy = -1; dy <= 1; dy++) {
        const ny = qy + dy
        if (ny < 0 || ny >= H) continue
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue
          const nx = (qx + dx + W) % W
          const r = ny * W + nx
          if (!seen.has(r) && mouthLen.has(r)) {
            seen.add(r)
            stack.push(r)
          }
        }
      }
    }
    mouths.push({ km, cx: sx / n, cy: sy / n })
  }
  mouths.sort((a, b) => b.km - a.km)
  const mouthKm = mouths.reduce((s, m) => s + m.km, 0)
  const perimeter = coastKm + mouthKm
  let mouthSpreadKm = 0
  if (mouths.length >= 2) {
    const [a, b] = mouths
    const dxPix = ((((b.cx - a.cx + W / 2) % W) + W) % W) - W / 2
    const midY = Math.min(H - 1, Math.max(0, Math.round((a.cy + b.cy) / 2)))
    mouthSpreadKm = Math.hypot(dxPix * kmXAtRow(g, midY), (b.cy - a.cy) * ky)
  }
  const planet = 4 * Math.PI * g.radiusKm * g.radiusKm
  return {
    px: pix.length,
    km2,
    fraction: km2 / planet,
    coastKm,
    mouths,
    mouthKm,
    widthKm: perimeter > 0 ? (2 * km2) / perimeter : 0,
    elongation: km2 > 0 ? (perimeter * perimeter) / (4 * Math.PI * km2) : 0,
    pixelKm: ky,
    mouthSpreadKm,
    ...(pix.length <= SHAPE_MAX_PX
      ? (({ length, width }) => ({ lengthPx: length, widthPx: width }))(shapeLength(pix, inside, W, H))
      : { lengthPx: 0, widthPx: 0 }),
  }
}

/* ----------------------------------------------------------- classifica */

export interface HydroGuess {
  hydro: HydroType
  /** Frases curtas do porque, para a ficha. */
  reasons: string[]
}

const fmt = (n: number) => Math.round(n).toLocaleString('pt-BR')

function areaText(km2: number): string {
  if (km2 >= 1e6) return (km2 / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi km²'
  if (km2 >= 1e4) return fmt(km2 / 1e3) + ' mil km²'
  return fmt(km2) + ' km²'
}

/** O tipo pela forma. A ordem das regras importa: do mais especifico ao geral. */
export function classifyHydro(f: HydroFeatures): HydroGuess {
  const reasons = [areaText(f.km2)]
  const width = 'largura média ~' + fmt(f.widthKm) + ' km'
  const pick = (hydro: HydroType, ...more: string[]): HydroGuess => ({ hydro, reasons: [...reasons, ...more] })

  if (f.lengthPx > 0 && isRiverShape(f.lengthPx, f.widthPx)) {
    return pick('rio', 'comprido e fino: ~' + fmt(f.lengthPx * f.pixelKm) + ' km de curso', width)
  }
  if (f.px >= RIVER_MIN_PX && f.widthKm <= RIVER_WIDTH_PX * f.pixelKm && f.elongation >= RIVER_ELONGATION) {
    return pick('rio', 'estreito e comprido', width)
  }
  // Grande o bastante, e oceano -- mesmo pintado inteiro, sem boca nenhuma.
  if (f.fraction >= OCEAN_FRACTION) {
    return pick('oceano', f.mouths.length ? f.mouths.length + ' bocas' : 'o corpo inteiro')
  }
  if (f.mouths.length === 0) {
    reasons.push('cercado de terra')
    if (f.fraction >= CLOSED_SEA) return pick('mar-fechado')
    if (f.fraction >= LAKE) return pick('lago')
    return pick('lagoa')
  }
  const bocas =
    f.mouths.length === 1
      ? '1 boca de ' + fmt(f.mouthKm) + ' km'
      : f.mouths.length + ' bocas (' + fmt(f.mouthKm) + ' km)'
  if (f.mouths.length >= 2 && f.fraction < STRAIT_MAX) {
    const [a, b] = f.mouths
    const avg = (a.km + b.km) / 2
    if (b.km >= 0.25 * a.km && f.mouthSpreadKm >= 4 * f.widthKm && f.mouthSpreadKm >= 1.5 * avg) {
      return pick('estreito', 'liga duas águas a ' + fmt(f.mouthSpreadKm) + ' km', width)
    }
  }
  if (f.elongation >= FJORD_ELONGATION && f.mouthKm <= 1.5 * f.widthKm) {
    return pick('fiorde', bocas, 'longo e estreito', width)
  }
  const m = f.mouthKm / Math.sqrt(f.km2)
  if (m < NARROW_MOUTH) return pick(f.fraction >= BIG ? 'mar-interior' : 'laguna', bocas, 'entrada estreita')
  if (m < WIDE_MOUTH) return pick(f.fraction >= GULF ? 'golfo' : 'baia', bocas)
  if (f.fraction >= BIG) return pick('mar-aberto', bocas, 'aberto ao oceano')
  if (f.fraction >= GULF) return pick('golfo', bocas, 'boca larga')
  if (f.fraction >= COVE) return pick('baia', bocas, 'boca larga')
  return pick('enseada', bocas, 'pequena e aberta')
}

/* --------------------------------------------------------------- nomes */

const PREFIX: Record<HydroType, string> = {
  oceano: 'Oceano',
  'mar-aberto': 'Mar',
  'mar-interior': 'Mar',
  'mar-fechado': 'Mar',
  golfo: 'Golfo',
  baia: 'Baía',
  enseada: 'Enseada',
  estreito: 'Estreito',
  fiorde: 'Fiorde',
  laguna: 'Laguna',
  lago: 'Lago',
  lagoa: 'Lagoa',
  rio: 'Rio',
}

const PREFIXES = new Set(Object.values(PREFIX))

const STARTS = ['b', 'c', 'd', 'f', 'g', 'l', 'm', 'n', 'p', 'r', 's', 't', 'v', 'z', 'br', 'cr', 'dr', 'fr', 'gr', 'tr', 'vr', 'ch', '', '', '']
const VOWELS = ['a', 'e', 'i', 'o', 'u', 'a', 'e', 'o', 'ai', 'ei', 'ou']
const INNER = ['l', 'r', 'n', 'm', 's', 'v', 'd', 't', 'lv', 'rn', 'nd', 'st', 'rv', 'lh', 'nh', 'ss', 'rr', 'str', 'z', 'c']
const ENDINGS = ['a', 'ia', 'ora', 'ena', 'ar', 'el', 'is', 'or', 'ânia', 'ávia', 'ira', 'ul', 'eia', 'ana', 'ona', 'ês', 'aris', 'ino']

/** Consoante simples e vogal pura, para a silaba do meio nao embolar. */
const SIMPLE_INNER = ['l', 'r', 'n', 'm', 's', 'v', 'd', 't', 'c', 'z']
const SIMPLE_VOWELS = ['a', 'e', 'i', 'o', 'u']

/** Um nome de fantasia: "Talvora", "Mirena", "Ostrávia". Duas ou tres silabas. */
export function inventCore(random: () => number = Math.random): string {
  const any = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)]
  let s = any(STARTS) + any(VOWELS)
  if (random() < 0.3) s += any(SIMPLE_INNER) + any(SIMPLE_VOWELS)
  s += any(INNER) + any(ENDINGS)
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function hydroPrefix(hydro: HydroType): string {
  return PREFIX[hydro]
}

/** "Golfo de Talvora", sem repetir nenhum nome de `taken` (minusculo). */
export function inventName(
  hydro: HydroType,
  taken: Set<string>,
  random: () => number = Math.random,
): string {
  for (let i = 0; i < 60; i++) {
    const name = PREFIX[hydro] + ' de ' + inventCore(random)
    if (!taken.has(name.toLowerCase())) return name
  }
  let n = 2
  const base = PREFIX[hydro] + ' de ' + inventCore(random)
  while (taken.has((base + ' ' + n).toLowerCase())) n++
  return base + ' ' + n
}

/**
 * O mesmo nome inventado, com o prefixo do tipo novo: "Lago de Talvora"
 * vira "Laguna de Talvora". Sem prefixo reconhecido, null.
 */
export function renameForType(name: string, hydro: HydroType): string | null {
  const at = name.indexOf(' de ')
  if (at < 0) return null
  const head = name.slice(0, at)
  if (!PREFIXES.has(head)) return null
  return PREFIX[hydro] + name.slice(at)
}

export function hydroLabel(hydro: HydroType | undefined): string {
  return hydro ? HYDRO_INFO[hydro].label : 'Mar'
}

/* --------------------------------------------------------- componentes */

export interface WaterBodies {
  /** Componente de cada pixel; -1 fora da agua. */
  labels: Int32Array
  px: number[]
  km2: number[]
  /** O oceano mundial (maior componente, se grande o bastante), ou -1. */
  ocean: number
}

/** Os corpos d'agua conexos (vizinhanca 4, dando a volta na emenda). */
export function waterBodies(base: MapBase, radiusKm: number, rows?: Float64Array): WaterBodies {
  const { width: W, height: H, terrain, phaseBit } = base
  const N = W * H
  const area = rows ?? rowAreas({ width: W, height: H, radiusKm })
  const LIQ = PHASE_BIT.liquid
  const labels = new Int32Array(N).fill(-1)
  const stack = new Int32Array(N)
  const px: number[] = []
  const km2: number[] = []
  for (let i = 0; i < N; i++) {
    if (labels[i] !== -1 || phaseBit[terrain[i]] !== LIQ) continue
    const id = px.length
    let n = 0
    let a = 0
    let sp = 0
    labels[i] = id
    stack[sp++] = i
    while (sp) {
      const p = stack[--sp]
      const x = p % W
      const y = (p - x) / W
      n++
      a += area[y]
      const row = y * W
      const r = row + (x + 1 === W ? 0 : x + 1)
      const l = row + (x === 0 ? W - 1 : x - 1)
      if (labels[r] === -1 && phaseBit[terrain[r]] === LIQ) (labels[r] = id), (stack[sp++] = r)
      if (labels[l] === -1 && phaseBit[terrain[l]] === LIQ) (labels[l] = id), (stack[sp++] = l)
      if (y > 0) {
        const u = p - W
        if (labels[u] === -1 && phaseBit[terrain[u]] === LIQ) (labels[u] = id), (stack[sp++] = u)
      }
      if (y < H - 1) {
        const d = p + W
        if (labels[d] === -1 && phaseBit[terrain[d]] === LIQ) (labels[d] = id), (stack[sp++] = d)
      }
    }
    px.push(n)
    km2.push(a)
  }
  let ocean = -1
  for (let c = 0; c < px.length; c++) if (ocean < 0 || km2[c] > km2[ocean]) ocean = c
  const planet = 4 * Math.PI * radiusKm * radiusKm
  if (ocean >= 0 && km2[ocean] < OCEAN_FRACTION * planet) ocean = -1
  return { labels, px, km2, ocean }
}

/* --------------------------------------------------------- canais finos */

/** Meia-largura maxima (em pixels) de um canal fino: ate ~2*3+1 = 7 px de largura. */
export const CHANNEL_HALF = 3
/** Rio: ao menos tantos pixels de comprimento... */
export const RIVER_MIN_LENGTH = 25
/** ...e comprimento / largura de ao menos isto (a costa recortada fica abaixo de ~11). */
export const RIVER_RATIO = 12

/** Vizinhos 4 de `p` (dando a volta na emenda); -1 alem dos polos. */
function neighbors4(p: number, W: number, H: number, out: Int32Array): void {
  const x = p % W
  const y = (p - x) / W
  const row = y * W
  out[0] = row + (x + 1 === W ? 0 : x + 1)
  out[1] = row + (x === 0 ? W - 1 : x - 1)
  out[2] = y > 0 ? p - W : -1
  out[3] = y < H - 1 ? p + W : -1
}

/**
 * Os trechos finos de um corpo d'agua (o rio que desagua no mar): a agua que
 * some numa abertura morfologica -- encolher `half` pixels a partir da terra e
 * crescer de volta. O mar largo volta inteiro; o canal estreito, nao.
 * Devolve os trechos, cada um uma lista de pixels (vizinhanca 4, com a emenda).
 */
export function thinChannels(
  base: MapBase,
  labels: Int32Array,
  comp: number,
  half = CHANNEL_HALF,
): Int32Array[] {
  const { width: W, height: H } = base
  const N = W * H
  const nb = new Int32Array(4)
  // 0 = nao e deste corpo; 1 = agua dele.
  const water = new Uint8Array(N)
  for (let i = 0; i < N; i++) if (labels[i] === comp) water[i] = 1
  // dist: 0 = longe da terra (ou fora); 1..half = distancia ate a terra.
  const dist = new Uint8Array(N)
  const queue = new Int32Array(N)
  let qh = 0
  let qt = 0
  // 1. Erosao: so a franja ate `half` pixels da terra ganha distancia.
  for (let i = 0; i < N; i++) {
    if (!water[i]) continue
    neighbors4(i, W, H, nb)
    if (!water[nb[0]] || !water[nb[1]] || (nb[2] >= 0 && !water[nb[2]]) || (nb[3] >= 0 && !water[nb[3]])) {
      dist[i] = 1
      queue[qt++] = i
    }
  }
  while (qh < qt) {
    const p = queue[qh++]
    const d = dist[p]
    if (d >= half) continue
    neighbors4(p, W, H, nb)
    for (let k = 0; k < 4; k++) {
      const q = nb[k]
      if (q >= 0 && water[q] && dist[q] === 0) {
        dist[q] = d + 1
        queue[qt++] = q
      }
    }
  }
  // Nucleo = agua com dist 0 (mais de `half` pixels da terra). Franja = dist > 0.
  // 2. Dilatacao: da borda do nucleo, `half` passos franja adentro.
  const back = new Uint8Array(N) // passos dados (1..half); 0 = nao voltou
  qh = qt = 0
  for (let i = 0; i < N; i++) {
    if (!water[i] || dist[i] === 0) continue
    neighbors4(i, W, H, nb)
    for (let k = 0; k < 4; k++) {
      const q = nb[k]
      if (q >= 0 && water[q] && dist[q] === 0) {
        back[i] = 1
        queue[qt++] = i
        break
      }
    }
  }
  while (qh < qt) {
    const p = queue[qh++]
    const s = back[p]
    if (s >= half) continue
    neighbors4(p, W, H, nb)
    for (let k = 0; k < 4; k++) {
      const q = nb[k]
      if (q >= 0 && water[q] && dist[q] !== 0 && back[q] === 0) {
        back[q] = s + 1
        queue[qt++] = q
      }
    }
  }
  // 3. A franja que nao voltou: os trechos finos, agrupados.
  const out: Int32Array[] = []
  for (let i = 0; i < N; i++) {
    if (!water[i] || dist[i] === 0 || back[i] !== 0) continue
    qh = qt = 0
    back[i] = 255
    queue[qt++] = i
    while (qh < qt) {
      const p = queue[qh++]
      neighbors4(p, W, H, nb)
      for (let k = 0; k < 4; k++) {
        const q = nb[k]
        if (q >= 0 && water[q] && dist[q] !== 0 && back[q] === 0) {
          back[q] = 255
          queue[qt++] = q
        }
      }
    }
    out.push(queue.slice(0, qt))
  }
  return out
}

/**
 * Comprimento (o maior caminho dentro da forma, em pixels: duas buscas em
 * largura) e largura media (pixels / comprimento) de uma forma pequena.
 */
export function shapeLength(
  pix: ArrayLike<number>,
  inside: (i: number) => boolean,
  W: number,
  H: number,
): { length: number; width: number } {
  if (pix.length === 0) return { length: 0, width: 0 }
  const nb = new Int32Array(4)
  const far = (start: number): [number, number] => {
    const depth = new Map<number, number>([[start, 0]])
    let frontier = [start]
    let last = start
    let d = 0
    while (frontier.length) {
      const next: number[] = []
      for (const p of frontier) {
        neighbors4(p, W, H, nb)
        for (let k = 0; k < 4; k++) {
          const q = nb[k]
          if (q >= 0 && !depth.has(q) && inside(q)) {
            depth.set(q, d + 1)
            next.push(q)
          }
        }
      }
      if (next.length) {
        d++
        last = next[0]
      }
      frontier = next
    }
    return [last, d]
  }
  const [a] = far(pix[0])
  const [, d] = far(a)
  const length = d + 1
  return { length, width: pix.length / length }
}

/** Forma de rio: comprido e fino. */
export function isRiverShape(length: number, width: number): boolean {
  return length >= RIVER_MIN_LENGTH && width <= 2 * CHANNEL_HALF + 1 && length / width >= RIVER_RATIO
}

/* ------------------------------------------------------------ estrutura */

export interface HydroStructure {
  /** Agua isolada sem nenhum mar: vira um mar novo com estes pixels. */
  create: { pixels: Int32Array; guess: HydroGuess }[]
  /** Agua sem dono num corpo isolado que ja tem um mar so: vai para ele. */
  extend: { slot: number; pixels: Int32Array }[]
  /** Lagos automaticos que se juntaram: `from` vira `into`. */
  merge: { into: number; from: number[]; pixels: Int32Array }[]
}

/** Mar que o editor pode mexer sozinho: tipo e nome ainda automaticos. */
export function isAutoSea(t: Territory): boolean {
  return t.kind === 'sea' && t.autoHydro !== false && t.autoName === true
}

/**
 * O que fazer com a agua isolada (tudo fora do oceano mundial). O oceano em
 * si fica com quem desenha: recortar mares nele e trabalho da ferramenta.
 */
export function planStructure(
  base: MapBase,
  territory: Uint16Array,
  territories: Territory[],
  radiusKm: number,
): HydroStructure {
  const { width: W, height: H } = base
  const g = { width: W, height: H, radiusKm }
  const rows = rowAreas(g)
  const bodies = waterBodies(base, radiusKm, rows)
  const { labels, ocean } = bodies
  const seas = new Map(territories.filter((t) => t.kind === 'sea').map((t) => [t.slot, t]))
  const count = bodies.px.length
  const wanted = (c: number) => c >= 0 && c !== ocean && bodies.px[c] >= MIN_PX

  // Os pixels de cada corpo isolado, num bloco so (offsets por corpo).
  const offset = new Int32Array(count + 1)
  for (let c = 0; c < count; c++) offset[c + 1] = offset[c] + (wanted(c) ? bodies.px[c] : 0)
  const pixels = new Int32Array(offset[count])
  const fill = offset.slice(0, count)
  const slotsOf = new Map<number, Map<number, number>>()
  for (let i = 0; i < labels.length; i++) {
    const c = labels[i]
    if (!wanted(c)) continue
    pixels[fill[c]++] = i
    const s = territory[i]
    if (s !== 0 && seas.has(s)) {
      let m = slotsOf.get(c)
      if (!m) slotsOf.set(c, (m = new Map()))
      m.set(s, (m.get(s) ?? 0) + 1)
    }
  }

  const out: HydroStructure = { create: [], extend: [], merge: [] }
  // Rios que desaguam no oceano: os canais finos e compridos dele.
  if (ocean >= 0) {
    const isWater = (i: number) => labels[i] >= 0
    for (const pix of thinChannels(base, labels, ocean)) {
      if (pix.length < RIVER_MIN_LENGTH) continue
      const set = new Set(pix)
      const { length, width } = shapeLength(pix, (i) => set.has(i), W, H)
      if (!isRiverShape(length, width)) continue
      const rivers = new Set<number>()
      const free: number[] = []
      for (const i of pix) {
        const s = territory[i]
        if (s === 0) free.push(i)
        else if (seas.get(s)?.hydro === 'rio') rivers.add(s)
      }
      if (rivers.size === 1) {
        const [slot] = rivers
        if (free.length) out.extend.push({ slot, pixels: Int32Array.from(free) })
      } else if (rivers.size === 0 && free.length >= 0.8 * pix.length) {
        const own = Int32Array.from(free)
        const mine = new Set(free)
        const f = regionFeatures(own, (i) => mine.has(i), isWater, g, rows)
        const guess = classifyHydro(f)
        // So vira rio se a ficha tambem vai dizer rio (senao a reclassificacao trocaria).
        // Uma boca so: canal com agua dos dois lados e passagem (estreito), nao rio.
        if (guess.hydro === 'rio' && f.mouths.length <= 1) out.create.push({ pixels: own, guess })
      }
    }
  }
  const liquid = (i: number) => labels[i] >= 0
  for (let c = 0; c < count; c++) {
    if (!wanted(c)) continue
    const pix = pixels.subarray(offset[c], offset[c + 1])
    const present = slotsOf.get(c)
    if (!present) {
      const f = regionFeatures(pix, (i) => labels[i] === c, liquid, g, rows)
      out.create.push({ pixels: pix.slice(), guess: classifyHydro(f) })
      continue
    }
    const free = () => pix.filter((i) => territory[i] === 0)
    if (present.size === 1) {
      const [slot] = present.keys()
      const unowned = free()
      if (unowned.length) out.extend.push({ slot, pixels: unowned })
      continue
    }
    // Varios mares no mesmo corpo isolado: so junta se todos forem automaticos.
    if (![...present.keys()].every((s) => isAutoSea(seas.get(s)!))) continue
    const [into] = [...present].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]
    const from = [...present.keys()].filter((s) => s !== into)
    out.merge.push({ into, from, pixels: pix.filter((i) => territory[i] === 0 || from.includes(territory[i])) })
  }
  return out
}

/* ----------------------------------------------------------- os mares */

/** Detecta o tipo de cada mar pintado (os de area zero ficam de fora). */
export function classifySeas(
  base: MapBase,
  territory: Uint16Array,
  territories: Territory[],
  radiusKm: number,
): Map<number, HydroGuess & { px: number }> {
  const { width: W, height: H, terrain, phaseBit } = base
  const g = { width: W, height: H, radiusKm }
  const rows = rowAreas(g)
  const seaSlots = new Set(territories.filter((t) => t.kind === 'sea').map((t) => t.slot))
  const counts = new Map<number, number>()
  for (let i = 0; i < territory.length; i++) {
    const s = territory[i]
    if (s !== 0 && seaSlots.has(s)) counts.set(s, (counts.get(s) ?? 0) + 1)
  }
  const lists = new Map<number, { pix: Int32Array; n: number }>()
  for (const [s, n] of counts) lists.set(s, { pix: new Int32Array(n), n: 0 })
  for (let i = 0; i < territory.length; i++) {
    const s = territory[i]
    if (s === 0) continue
    const l = lists.get(s)
    if (l) l.pix[l.n++] = i
  }
  const LIQ = PHASE_BIT.liquid
  const liquid = (i: number) => phaseBit[terrain[i]] === LIQ
  const out = new Map<number, HydroGuess & { px: number }>()
  for (const [slot, { pix }] of lists) {
    const f = regionFeatures(pix, (i) => territory[i] === slot, liquid, g, rows)
    out.set(slot, { ...classifyHydro(f), px: f.px })
  }
  return out
}

/* ------------------------------------------------------ de longe, some */

/**
 * Abaixo deste zoom, rios, lagoas e enseadas nao sao desenhados nem ganham
 * nome: a agua deles continua no chao, mas o mapa inteiro nao paga um
 * contorno vetorial por fiapo. Chegando perto (ou selecionando o pais em
 * volta), aparecem.
 */
export const DETAIL_SCALE = 0.6
const DETAIL_HYDRO: ReadonlySet<HydroType> = new Set<HydroType>(['rio', 'lagoa', 'enseada'])

/** Os corpos d'agua miudos e, de cada um, quem esta em volta (para revelar). */
export function detailWater(
  territories: Territory[],
  neighbors: Map<number, Set<number>>,
): Map<number, Set<number>> {
  const out = new Map<number, Set<number>>()
  for (const t of territories) {
    if (t.kind === 'sea' && t.hydro && DETAIL_HYDRO.has(t.hydro)) {
      out.set(t.slot, neighbors.get(t.slot) ?? new Set())
    }
  }
  return out
}

/** Quem fica escondido agora: os miudos, menos o selecionado e os do pais selecionado. */
export function hiddenWater(
  detail: Map<number, Set<number>> | undefined,
  scale: number,
  selectedSlot: number | null,
): Set<number> | null {
  if (!detail || detail.size === 0 || scale >= DETAIL_SCALE) return null
  const out = new Set<number>()
  for (const [slot, near] of detail) {
    if (selectedSlot !== null && (slot === selectedSlot || near.has(selectedSlot))) continue
    out.add(slot)
  }
  return out
}
