import { labelAnchors, type LabelAnchor } from './labels'
import { traceLayer, type Loop } from './trace'
import type { Rect } from '../types'

/**
 * Refazer so o que a pincelada mexeu.
 *
 * Contorno e ponto do nome de um slot so dependem dos pixels dele: a borda e
 * onde ele deixa de ser ele. Entao, depois de um traco, basta recortar a caixa
 * dos slots tocados (com 1 px de folga), zerar quem nao e deles e rodar o
 * mesmo calculo no recorte -- em vez de varrer as 8 milhoes de posicoes do
 * mapa para cada pais e bioma.
 */

/** Recorte maior que isso do mapa: vale mais refazer tudo de uma vez. */
const MAX_FRACTION = 0.4

export interface Crop {
  layer: Uint16Array
  x0: number
  y0: number
  width: number
  height: number
}

/** A caixa (com folga) dos slots, no recorte, so com eles; null se grande demais. */
export function cropSlots(
  layer: Uint16Array,
  width: number,
  height: number,
  slots: ReadonlySet<number>,
  boxes: ReadonlyMap<number, Rect>,
): Crop | null {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -1
  let y1 = -1
  for (const s of slots) {
    const b = boxes.get(s)
    if (!b) continue
    if (b.x0 < x0) x0 = b.x0
    if (b.y0 < y0) y0 = b.y0
    if (b.x1 > x1) x1 = b.x1
    if (b.y1 > y1) y1 = b.y1
  }
  if (x1 < 0) return { layer: new Uint16Array(0), x0: 0, y0: 0, width: 0, height: 0 }
  // Encostou na emenda: o slot pode continuar do outro lado. A largura toda
  // faz o recorte dar a volta como o mapa (o nome e o contorno contam com isso).
  if (x0 === 0 || x1 === width - 1) {
    x0 = 1
    x1 = width - 2
  }
  x0 = Math.max(0, x0 - 1)
  y0 = Math.max(0, y0 - 1)
  x1 = Math.min(width - 1, x1 + 1)
  y1 = Math.min(height - 1, y1 + 1)
  const cw = x1 - x0 + 1
  const ch = y1 - y0 + 1
  if (cw * ch > MAX_FRACTION * width * height) return null
  const out = new Uint16Array(cw * ch)
  for (let y = 0; y < ch; y++) {
    const src = (y + y0) * width + x0
    const dst = y * cw
    for (let x = 0; x < cw; x++) {
      const v = layer[src + x]
      if (v !== 0 && slots.has(v)) out[dst + x] = v
    }
  }
  return { layer: out, x0, y0, width: cw, height: ch }
}

/** Os contornos dos slots do recorte, de volta em coordenadas do mapa. */
export function traceCrop(crop: Crop): Map<number, Loop[]> {
  const out = traceLayer(crop.layer, crop.width, crop.height)
  if (crop.x0 === 0 && crop.y0 === 0) return out
  for (const loops of out.values()) {
    for (const loop of loops) {
      for (let k = 0; k < loop.length; k += 2) {
        loop[k] += crop.x0
        loop[k + 1] += crop.y0
      }
    }
  }
  return out
}

/** O ponto do nome dos slots do recorte, em coordenadas do mapa. */
export function anchorsCrop(
  crop: Crop,
  layer: Uint16Array,
  width: number,
): Map<number, LabelAnchor> {
  const out = labelAnchors(crop.layer, crop.width, crop.height)
  for (const [slot, a] of out) {
    const x = a.anchor[0] + crop.x0
    const y = a.anchor[1] + crop.y0
    // A largura na linha conta no mapa inteiro (o slot pode dar a volta).
    const row = y * width
    let span = 1
    for (let k = 1; k < width && layer[row + ((x - k + width) % width)] === slot; k++) span++
    for (let k = 1; span < width && layer[row + ((x + k) % width)] === slot; k++) span++
    out.set(slot, { anchor: [x, y], radius: a.radius, span })
  }
  return out
}

/** O que mudou numa camada desde a ultima medicao: os slots e o recorte deles. */
export interface LayerChange {
  /** Slots tocados, inclusive os que sumiram. */
  slots: ReadonlySet<number>
  crop: Crop
}

/** Por camada, o que mudou; null = refazer tudo. */
export interface LayerDirty {
  /** A layerVersion a que isto se refere. */
  version: number
  territory: LayerChange | null
  biome: LayerChange | null
}

/**
 * Quem faz fronteira com quem, refeito so em volta dos slots tocados: as
 * relacoes deles saem e voltam pelo que o recorte mostra agora; as dos
 * outros entre si nao mudaram. Mesmo criterio de slotNeighbors (a emenda da
 * a volta; 0 nao e vizinho).
 */
export function neighborsCrop(
  layer: Uint16Array,
  width: number,
  crop: Crop,
  touched: ReadonlySet<number>,
  prev: ReadonlyMap<number, ReadonlySet<number>>,
): Map<number, Set<number>> {
  const out = new Map<number, Set<number>>()
  for (const [slot, set] of prev) {
    if (touched.has(slot)) continue
    const keep = new Set<number>()
    for (const n of set) if (!touched.has(n)) keep.add(n)
    if (keep.size) out.set(slot, keep)
  }
  const link = (a: number, b: number) => {
    const set = out.get(a)
    if (set) set.add(b)
    else out.set(a, new Set([b]))
  }
  const pair = (a: number, b: number) => {
    if (b === 0 || b === a || !(touched.has(a) || touched.has(b))) return
    link(a, b)
    link(b, a)
  }
  const full = crop.width === width
  const x1 = crop.x0 + crop.width - 1
  const y1 = crop.y0 + crop.height - 1
  for (let y = crop.y0; y <= y1; y++) {
    const row = y * width
    for (let x = crop.x0; x <= x1; x++) {
      const a = layer[row + x]
      if (a === 0) continue
      if (x < x1) pair(a, layer[row + x + 1])
      else if (full) pair(a, layer[row])
      if (y < y1) pair(a, layer[row + x + width])
    }
  }
  return out
}
