import type { Rect } from '../types'

/** Onde a vista do mapa fica: deslocamento em pixels de tela e escala. */
export interface Frame {
  x: number
  y: number
  scale: number
}

/** O que basta saber de um pais (ou bioma) para enquadra-lo. */
export interface FrameTarget {
  bbox: Rect
  /** O ponto mais fundo: o centro da parte principal. */
  anchor: [number, number]
  /** Largura na linha do anchor, dando a volta na emenda. */
  span: number
  area: number
}

/** Quanto da tela o pais ocupa, no lado mais apertado. */
const FILL = 0.6

/**
 * A vista que centraliza o pais e o mostra inteiro, com folga: pais grande
 * afasta, pais pequeno aproxima, sempre entre `minScale` e `maxScale`.
 * Quem cruza a emenda tem a caixa do mapa todo na largura; ai vale a parte
 * em volta do ponto mais fundo, com a largura da linha dele.
 */
export function frameFor(
  target: FrameTarget,
  mapWidth: number,
  view: { w: number; h: number },
  minScale: number,
  maxScale: number,
): Frame {
  const { bbox, anchor, span, area } = target
  const wraps = bbox.x0 <= 0 && bbox.x1 >= mapWidth - 1
  const bh = bbox.y1 - bbox.y0 + 1
  let bw = bbox.x1 - bbox.x0 + 1
  let cx = (bbox.x0 + bbox.x1 + 1) / 2
  if (wraps) {
    bw = Math.min(mapWidth, Math.max(span, Math.sqrt(area)))
    cx = anchor[0] + 0.5
  }
  const cy = (bbox.y0 + bbox.y1 + 1) / 2
  const fit = Math.min((view.w * FILL) / bw, (view.h * FILL) / bh)
  const scale = Math.min(maxScale, Math.max(minScale, fit))
  return { scale, x: view.w / 2 - cx * scale, y: view.h / 2 - cy * scale }
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

/**
 * Um quadro do caminho de `from` ate `to`, com t de 0 a 1. O centro anda em
 * linha reta no mapa e a escala muda em proporcao (geometrica): assim o
 * zoom parece constante e o pais alvo nao escorrega para fora da tela.
 */
export function frameBetween(from: Frame, to: Frame, view: { w: number; h: number }, t: number): Frame {
  const e = easeInOut(Math.min(1, Math.max(0, t)))
  const c0x = (view.w / 2 - from.x) / from.scale
  const c0y = (view.h / 2 - from.y) / from.scale
  const c1x = (view.w / 2 - to.x) / to.scale
  const c1y = (view.h / 2 - to.y) / to.scale
  const scale = from.scale * Math.pow(to.scale / from.scale, e)
  const cx = c0x + (c1x - c0x) * e
  const cy = c0y + (c1y - c0y) * e
  if (e >= 1) return to
  return { scale, x: view.w / 2 - cx * scale, y: view.h / 2 - cy * scale }
}

/** Mais longe (em distancia e em zoom), mais tempo: de 450 a 900 ms. */
export function frameDuration(from: Frame, to: Frame, view: { w: number; h: number }): number {
  const zoom = Math.abs(Math.log2(to.scale / from.scale))
  const c0x = (view.w / 2 - from.x) / from.scale
  const c0y = (view.h / 2 - from.y) / from.scale
  const c1x = (view.w / 2 - to.x) / to.scale
  const c1y = (view.h / 2 - to.y) / to.scale
  // Distancia em telas, na escala menor das duas.
  const s = Math.min(from.scale, to.scale)
  const screens = (Math.hypot(c1x - c0x, c1y - c0y) * s) / Math.max(1, Math.hypot(view.w, view.h))
  return Math.min(900, Math.max(450, 450 + 150 * zoom + 300 * screens))
}
