/**
 * Onde e como os nomes entram no mapa.
 *
 * Duas pecas:
 * - `labelAnchors`: para cada pais, o ponto mais "fundo" dele (o centro do
 *   maior circulo que cabe dentro) e quanto espaco ha na horizontal ali. O
 *   centro de massa caia no mar em paises em C e na emenda em paises que
 *   cruzam o mapa; o ponto mais fundo esta sempre no miolo da maior parte.
 * - `layoutLabels`: a diagramacao na tela. O tamanho da letra cresce devagar
 *   com o pais (logaritmo), entao grande e pequeno ficam na mesma familia de
 *   tamanhos; o nome quebra em duas linhas ou encolhe para caber; nenhum nome
 *   pisa em outro nem sai do mapa; e o nome de um ponto troca de lado ou some
 *   quando nao ha lugar para ele.
 */

import { visibleCopies } from './wrap'

export interface LabelAnchor {
  /** O ponto mais fundo do slot, em pixels do mapa. */
  anchor: [number, number]
  /** Raio do maior circulo que cabe ali, em pixels do mapa. */
  radius: number
  /** Largura do slot na linha do ponto, em pixels do mapa. */
  span: number
}

/** Passos da distancia chanfrada: 3 na reta, 4 na diagonal (~3 * raiz de 2). */
const STRAIGHT = 3
const DIAGONAL = 4
/** Entre os pixels quase tao fundos quanto o mais fundo, vale o mais central. */
const DEEP_ENOUGH = 0.85

/**
 * Distancia de cada pixel ate a fronteira do proprio slot, numa passada so
 * para todos os slots; depois, por slot, o pixel mais fundo. Entre os que
 * empatam (um pais comprido e fino tem o mesmo fundo de ponta a ponta), o
 * mais perto do centro de massa -- senao o nome iria para uma das pontas.
 */
export function labelAnchors(
  layer: Uint16Array,
  width: number,
  height: number,
): Map<number, LabelAnchor> {
  const n = width * height
  const dist = new Uint16Array(n)
  const INF = 65535
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      const i = row + x
      const slot = layer[i]
      // A emenda nao e fronteira: o mapa da a volta.
      const left = row + (x === 0 ? width - 1 : x - 1)
      const right = row + (x === width - 1 ? 0 : x + 1)
      const edge =
        slot === 0 ||
        y === 0 ||
        y === height - 1 ||
        layer[left] !== slot ||
        layer[right] !== slot ||
        layer[i - width] !== slot ||
        layer[i + width] !== slot
      dist[i] = edge ? 0 : INF
    }
  }
  // Ida: de cima para baixo, da esquerda para a direita.
  for (let y = 1; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      const i = row + x
      let d = dist[i]
      if (d === 0) continue
      if (x > 0 && dist[i - 1] + STRAIGHT < d) d = dist[i - 1] + STRAIGHT
      if (dist[i - width] + STRAIGHT < d) d = dist[i - width] + STRAIGHT
      if (x > 0 && dist[i - width - 1] + DIAGONAL < d) d = dist[i - width - 1] + DIAGONAL
      if (x < width - 1 && dist[i - width + 1] + DIAGONAL < d) d = dist[i - width + 1] + DIAGONAL
      dist[i] = d
    }
  }
  // Volta: de baixo para cima, da direita para a esquerda.
  for (let y = height - 2; y >= 0; y--) {
    const row = y * width
    for (let x = width - 1; x >= 0; x--) {
      const i = row + x
      let d = dist[i]
      if (d === 0) continue
      if (x < width - 1 && dist[i + 1] + STRAIGHT < d) d = dist[i + 1] + STRAIGHT
      if (dist[i + width] + STRAIGHT < d) d = dist[i + width] + STRAIGHT
      if (x < width - 1 && dist[i + width + 1] + DIAGONAL < d) d = dist[i + width + 1] + DIAGONAL
      if (x > 0 && dist[i + width - 1] + DIAGONAL < d) d = dist[i + width - 1] + DIAGONAL
      dist[i] = d
    }
  }

  // Por slot: o fundo maximo e o centro de massa.
  const deepest = new Map<number, { max: number; sx: number; sy: number; count: number }>()
  for (let i = 0; i < n; i++) {
    const slot = layer[i]
    if (slot === 0) continue
    const x = i % width
    let s = deepest.get(slot)
    if (!s) {
      s = { max: 0, sx: 0, sy: 0, count: 0 }
      deepest.set(slot, s)
    }
    if (dist[i] > s.max) s.max = dist[i]
    s.sx += x
    s.sy += (i - x) / width
    s.count++
  }

  // O mais central entre os fundos o bastante.
  const best = new Map<number, { i: number; score: number }>()
  for (let i = 0; i < n; i++) {
    const slot = layer[i]
    if (slot === 0) continue
    const s = deepest.get(slot)!
    if (dist[i] < s.max * DEEP_ENOUGH) continue
    const x = i % width
    const y = (i - x) / width
    const dx = x - s.sx / s.count
    const dy = y - s.sy / s.count
    const score = dx * dx + dy * dy
    const b = best.get(slot)
    if (!b || score < b.score) best.set(slot, { i, score })
  }

  const out = new Map<number, LabelAnchor>()
  for (const [slot, { i }] of best) {
    const x = i % width
    const y = (i - x) / width
    const row = y * width
    // Largura na linha: anda para os dois lados, dando a volta na emenda.
    let span = 1
    for (let k = 1; k < width && layer[row + ((x - k + width) % width)] === slot; k++) span++
    for (let k = 1; span < width && layer[row + ((x + k) % width)] === slot; k++) span++
    out.set(slot, {
      anchor: [x, y],
      radius: Math.max(dist[i] / STRAIGHT, 0.5),
      span,
    })
  }
  return out
}

/* ------------------------------------------------------------ diagramacao */

/** Fonte dos nomes de pais e de mar (italico): a mesma na medida e no desenho. */
export function labelFont(size: number, sea: boolean): string {
  return (sea ? 'italic 600 ' : '600 ') + size.toFixed(1) + 'px Inter, Segoe UI, sans-serif'
}

/** Menor e maior letra de nome de pais, em pixels de tela. */
export const LABEL_MIN = 10
export const LABEL_MAX = 18
/** Abaixo disto o nome pode encolher para caber, mas nao mais. */
const LABEL_FLOOR = 9
/** Pais menor que isto na tela (lado de um quadrado equivalente) fica sem nome. */
const LABEL_MIN_SIDE = 18
/** Folga entre nomes, em pixels de tela. */
const GAP = 3

/**
 * O tamanho da letra pelo tamanho do pais na tela: dobrar o pais soma ~2,8px.
 * Assim um imperio fica so um pouco maior que um pais medio, em vez de
 * gigante, e o medio nao some.
 */
export function labelSize(side: number): number {
  const size = LABEL_MIN + 2.8 * Math.log2(Math.max(side, 1) / 40)
  return Math.min(LABEL_MAX, Math.max(LABEL_MIN, size))
}

export interface CountryLabelIn {
  slot: number
  name: string
  sea: boolean
  /** Em pixels do mapa. */
  anchor: [number, number]
  /** Area em pixels do mapa. */
  area: number
  /** Largura disponivel na linha do nome, em pixels do mapa. */
  span: number
  /** Selecionado: entra primeiro e nunca some por falta de espaco. */
  selected: boolean
}

export interface CountryLabel {
  slot: number
  sea: boolean
  lines: string[]
  /** Centro do bloco de texto, na tela. */
  x: number
  y: number
  size: number
  /** Espaco extra entre letras, em pixels. */
  tracking: number
  box: Box
}

export interface PoiLabelIn {
  id: string
  name: string
  /** Centro do alfinete, na tela. */
  x: number
  y: number
  /** Menor = mais importante (capital antes de ruina). */
  rank: number
  selected: boolean
  /** Metade do simbolo, em pixels de tela (padrao: PIN_HALF). */
  half?: number
  /** Capital: o nome tem letra maior. */
  capital?: boolean
  /** Tem o selinho "+N" (no canto de cima, a direita): o nome desvia dele. */
  badge?: boolean
}

export type PoiSide = 'right' | 'left' | 'top' | 'bottom' | null

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface LayoutView {
  /** Deslocamento e escala do mapa na tela. */
  x: number
  y: number
  scale: number
  /** Tamanho da area visivel. */
  w: number
  h: number
  /** Largura do mapa, em pixels do mapa. */
  mapWidth: number
  /**
   * O mapa se repete de lado (da a volta): cada pais ganha um nome em cada
   * copia visivel, e o nome nao precisa ficar dentro de uma copia so.
   */
  wrap?: boolean
}

/** Mede um texto na fonte de nome de pais (ou de mar, em italico). */
export type Measure = (text: string, size: number, sea: boolean, tracking: number) => number
/** Mede o nome de um ponto (fonte fixa; a da capital e maior). */
export type MeasurePoi = (text: string, capital: boolean) => number

/** Metade do simbolo do ponto, quando nao vem dito. */
const PIN_HALF = 6
/** Distancia entre o simbolo e o nome. */
const POI_NAME_GAP = 4
const POI_NAME_HALF_HEIGHT = 8

/* ------------------------------------------------------- pontos que se encostam */

export interface PoiMarkIn {
  id: string
  /** Centro do simbolo, na tela. */
  x: number
  y: number
  /** Metade do simbolo, em pixels de tela. */
  half: number
  /** Menor = mais importante. */
  rank: number
  selected: boolean
}

/**
 * Folga minima entre dois simbolos, em pixels de tela: zero, so esconde quem
 * de fato se sobrepoe (dois pontos a 1px do mapa ainda se separam no zoom
 * maximo).
 */
const MARK_GAP = 0

/**
 * Quem aparece quando simbolos se encostam: o selecionado, depois o mais
 * importante, depois o id (para nao trocar a cada quadro). Um ponto so entra
 * se nao pisa em nenhum ja aceito; os que ficam de fora vao para o aceito
 * mais perto, que mostra "+N".
 */
export function declutterPois(marks: PoiMarkIn[]): {
  kept: Set<string>
  hidden: Map<string, string[]>
} {
  const order = [...marks].sort(
    (a, b) =>
      Number(b.selected) - Number(a.selected) ||
      a.rank - b.rank ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )
  const accepted: PoiMarkIn[] = []
  const hidden = new Map<string, string[]>()
  for (const m of order) {
    const clash = accepted.some(
      (a) =>
        Math.abs(a.x - m.x) < a.half + m.half + MARK_GAP &&
        Math.abs(a.y - m.y) < a.half + m.half + MARK_GAP,
    )
    if (!clash) {
      accepted.push(m)
      continue
    }
    let near = accepted[0]!
    let best = Infinity
    for (const a of accepted) {
      const d = (a.x - m.x) ** 2 + (a.y - m.y) ** 2
      if (d < best) {
        best = d
        near = a
      }
    }
    const list = hidden.get(near.id)
    if (list) list.push(m.id)
    else hidden.set(near.id, [m.id])
  }
  return { kept: new Set(accepted.map((a) => a.id)), hidden }
}

const hits = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1

/** Quebra em duas linhas no espaco que deixa as metades mais parecidas. */
function splitTwo(text: string): [string, string] | null {
  const words = text.split(' ')
  if (words.length < 2) return null
  let best: [string, string] | null = null
  let bestDiff = Infinity
  for (let k = 1; k < words.length; k++) {
    const a = words.slice(0, k).join(' ')
    const b = words.slice(k).join(' ')
    const diff = Math.abs(a.length - b.length)
    if (diff < bestDiff) {
      bestDiff = diff
      best = [a, b]
    }
  }
  return best
}

export function layoutLabels(
  countries: CountryLabelIn[],
  pois: PoiLabelIn[],
  view: LayoutView,
  measure: Measure,
  measurePoi: MeasurePoi | null,
): { countries: CountryLabel[]; poiSides: Map<string, PoiSide> } {
  const { scale } = view
  const mapX0 = view.x
  const mapX1 = view.x + view.mapWidth * scale

  // Os simbolos sao obstaculos para todos os nomes.
  const pins: Box[] = pois.map((p) => {
    const h = p.half ?? PIN_HALF
    return { x0: p.x - h, y0: p.y - h, x1: p.x + h, y1: p.y + h }
  })
  // O selinho "+N" e obstaculo ate para o nome do proprio ponto.
  const badges: Box[] = pois.flatMap((p) => {
    if (!p.badge) return []
    const h = p.half ?? PIN_HALF
    return [{ x0: p.x + h - 3, y0: p.y - h - 9, x1: p.x + h + 16, y1: p.y - h + 4 }]
  })
  const placed: Box[] = []
  const out: CountryLabel[] = []

  const order = [...countries].sort(
    (a, b) => Number(b.selected) - Number(a.selected) || b.area - a.area,
  )
  const span = view.mapWidth * scale
  const copies = view.wrap ? visibleCopies(view.x, span, view.w) : [0]
  const instances = order.flatMap((c) => copies.map((k) => ({ c, shift: k * span })))
  for (const { c, shift } of instances) {
    const sx = c.anchor[0] * scale + view.x + shift
    const sy = c.anchor[1] * scale + view.y
    if (sx < -200 || sy < -60 || sx > view.w + 200 || sy > view.h + 60) continue
    const side = Math.sqrt(c.area) * scale
    if (side < LABEL_MIN_SIDE && !c.selected) continue

    const text = c.sea ? c.name : c.name.toLocaleUpperCase('pt-BR')
    const room = Math.max(c.span * scale * 0.92, side * 0.6)
    let size = labelSize(side)
    let lines = [text]
    let width = measure(text, size, c.sea, 0)
    if (width > room) {
      const two = splitTwo(text)
      if (two) {
        const w2 = Math.max(measure(two[0], size, c.sea, 0), measure(two[1], size, c.sea, 0))
        if (w2 < width) {
          lines = two
          width = w2
        }
      }
    }
    if (width > room) {
      const shrunk = Math.max(LABEL_FLOOR, size * (room / width))
      width *= shrunk / size
      size = shrunk
    }
    // Pais grande com folga: as letras se espalham, como num atlas.
    let tracking = 0
    const chars = Math.max(...lines.map((l) => l.length))
    if (lines.length === 1 && chars > 1 && side > 120) {
      const spare = room * 0.55 - width
      if (spare > 0) tracking = Math.min(size * 0.45, spare / (chars - 1))
      if (tracking > 0) width = measure(text, size, c.sea, tracking)
    }

    const lineHeight = size * 1.15
    const height = lineHeight * lines.length
    // Primeiro no ponto; depois um pouco acima e abaixo, se ali estiver ocupado.
    const offsets = [0, -0.9, 0.9, -1.8, 1.8].map((k) => k * height)
    // Dentro do mapa: o nome nao sai pela borda.
    const cx = view.wrap ? sx : Math.min(Math.max(sx, mapX0 + width / 2 + 2), mapX1 - width / 2 - 2)
    const boxAt = (dy: number) => ({
      x0: cx - width / 2 - GAP,
      y0: sy + dy - height / 2 - GAP,
      x1: cx + width / 2 + GAP,
      y1: sy + dy + height / 2 + GAP,
    })
    // Alfinete e obstaculo preferencial: um pais cheio de pontos ainda leva
    // o nome (por baixo deles); outro nome, nunca.
    const freeOfLabels = (box: Box) => !placed.some((b) => hits(b, box))
    let chosen: Box | null =
      offsets.map(boxAt).find((box) => freeOfLabels(box) && !pins.some((b) => hits(b, box))) ??
      offsets.map(boxAt).find(freeOfLabels) ??
      null
    if (!chosen) {
      if (!c.selected) continue
      chosen = { x0: cx - width / 2, y0: sy - height / 2, x1: cx + width / 2, y1: sy + height / 2 }
    }
    placed.push(chosen)
    out.push({
      slot: c.slot,
      sea: c.sea,
      lines,
      x: (chosen.x0 + chosen.x1) / 2,
      y: (chosen.y0 + chosen.y1) / 2,
      size,
      tracking,
      box: chosen,
    })
  }

  // Nomes dos pontos: depois dos paises, por importancia. Direita, esquerda,
  // em cima, embaixo, ou nenhum (o simbolo fica).
  const poiSides = new Map<string, PoiSide>()
  if (measurePoi) {
    const poiOrder = pois
      .map((p, k) => ({ p, k }))
      .sort((a, b) => Number(b.p.selected) - Number(a.p.selected) || a.p.rank - b.p.rank)
    for (const { p, k } of poiOrder) {
      const w = measurePoi(p.name, !!p.capital)
      const off = (p.half ?? PIN_HALF) + POI_NAME_GAP
      const hh = POI_NAME_HALF_HEIGHT
      const y0 = p.y - hh
      const y1 = p.y + hh
      const boxes: [Exclude<PoiSide, null>, Box][] = [
        ['right', { x0: p.x + off, y0, x1: p.x + off + w, y1 }],
        ['left', { x0: p.x - off - w, y0, x1: p.x - off, y1 }],
        ['top', { x0: p.x - w / 2, y0: p.y - off - 2 * hh, x1: p.x + w / 2, y1: p.y - off }],
        ['bottom', { x0: p.x - w / 2, y0: p.y + off, x1: p.x + w / 2, y1: p.y + off + 2 * hh }],
      ]
      const free = (box: Box) =>
        !placed.some((b) => hits(b, box)) &&
        !pins.some((b, j) => j !== k && hits(b, box)) &&
        !badges.some((b) => hits(b, box))
      const found = boxes.find(([, box]) => free(box)) ?? (p.selected ? boxes[0] : null)
      if (found) placed.push(found[1])
      poiSides.set(p.id, found ? found[0] : null)
    }
  }
  return { countries: out, poiSides }
}
