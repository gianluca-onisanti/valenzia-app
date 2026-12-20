/*
 * Estradas: so ilustrativas, marcam por onde da para andar com seguranca.
 * Cada uma e uma linha de pontos em pixels do mapa. O mapa da a volta, entao
 * os pontos de uma estrada que cruza a emenda nao sao "dobrados" de volta:
 * cada ponto fica na copia mais perto do anterior (x pode passar de width).
 */
import type { Poi, Road } from '../types'
import { distanceKm } from './places'
import { nearestCopy, wrapX } from './wrap'

export type RoadPoint = [number, number]

/** A partir de quantas vezes o mapa inteiro as estradas aparecem (o zoom das cidades). */
export const ROAD_ZOOM = 3
/** A transicao: comecam a surgir um pouco antes e ficam firmes um pouco depois. */
const ROAD_FADE_FROM = 2.6
const ROAD_FADE_TO = 3.2

/** O quanto a estrada aparece (0 a 1) neste zoom, em multiplos do mapa inteiro. */
export function roadAlpha(zoomRel: number): number {
  const t = (zoomRel - ROAD_FADE_FROM) / (ROAD_FADE_TO - ROAD_FADE_FROM)
  const c = t < 0 ? 0 : t > 1 ? 1 : t
  return c * c * (3 - 2 * c)
}

export function roadsVisible(zoomRel: number): boolean {
  return roadAlpha(zoomRel) > 0
}

export interface RoadHit {
  /** O trecho: entre points[seg] e points[seg + 1]. */
  seg: number
  /** 0 a 1 ao longo do trecho. */
  t: number
  /** O ponto da estrada mais perto, ja na copia da estrada. */
  x: number
  y: number
  /** Distancia ate ele, em pixels do mapa. */
  dist: number
}

/**
 * O ponto da estrada mais perto de (x, y). `width` faz o clique em qualquer
 * copia do mapa valer: x e trazido para perto de cada trecho.
 */
export function nearestOnRoad(points: RoadPoint[], x: number, y: number, width: number): RoadHit | null {
  let best: RoadHit | null = null
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, ay] = points[i]!
    const [bx, by] = points[i + 1]!
    const px = nearestCopy(x, (ax + bx) / 2, width)
    const dx = bx - ax
    const dy = by - ay
    const len2 = dx * dx + dy * dy
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (y - ay) * dy) / len2)) : 0
    const qx = ax + dx * t
    const qy = ay + dy * t
    const dist = Math.hypot(px - qx, y - qy)
    if (!best || dist < best.dist) best = { seg: i, t, x: qx, y: qy, dist }
  }
  return best
}

/**
 * Corta a estrada no ponto: duas estradas, cada uma com a sua ficha. Perto de
 * um vertice (a `snap` pixels), corta nele, sem repetir ponto. Na ponta nao ha
 * o que cortar: null.
 */
export function splitRoad(road: Road, hit: RoadHit, newId: string, snap = 0.5): [Road, Road] | null {
  const pts = road.points
  let first: RoadPoint[]
  let second: RoadPoint[]
  const a = pts[hit.seg]!
  const b = pts[hit.seg + 1]!
  const nearA = Math.hypot(hit.x - a[0], hit.y - a[1]) <= snap
  const nearB = Math.hypot(hit.x - b[0], hit.y - b[1]) <= snap
  if (nearA) {
    first = pts.slice(0, hit.seg + 1)
    second = pts.slice(hit.seg)
  } else if (nearB) {
    first = pts.slice(0, hit.seg + 2)
    second = pts.slice(hit.seg + 1)
  } else {
    const at: RoadPoint = [round2(hit.x), round2(hit.y)]
    first = [...pts.slice(0, hit.seg + 1), at]
    second = [at, ...pts.slice(hit.seg + 1)]
  }
  if (first.length < 2 || second.length < 2) return null
  return [
    { ...road, points: first },
    { id: newId, name: nextName(road.name), points: second, ...(road.descricao ? { descricao: road.descricao } : {}) },
  ]
}

/** "Rota do Sal" -> "Rota do Sal (2)"; "Rota (2)" -> "Rota (3)". */
export function nextName(name: string): string {
  const m = /^(.*) \((\d+)\)$/.exec(name)
  return m ? m[1] + ' (' + (Number(m[2]) + 1) + ')' : name + ' (2)'
}

/** Um vertice novo no trecho `seg`. */
export function insertVertex(points: RoadPoint[], seg: number, x: number, y: number): RoadPoint[] {
  return [...points.slice(0, seg + 1), [round2(x), round2(y)], ...points.slice(seg + 1)]
}

/** O vertice mais perto de (x, y), a ate `tol` pixels do mapa; -1 se nenhum. */
export function vertexAt(points: RoadPoint[], x: number, y: number, tol: number, width: number): number {
  let best = -1
  let bestDist = tol
  points.forEach(([px, py], i) => {
    const d = Math.hypot(nearestCopy(x, px, width) - px, y - py)
    if (d <= bestDist) {
      best = i
      bestDist = d
    }
  })
  return best
}

/** O comprimento pelo globo, em km (a emenda conta como caminho continuo). */
export function roadLengthKm(points: RoadPoint[], width: number, height: number, radiusKm: number): number {
  let km = 0
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, ay] = points[i]!
    const [bx, by] = points[i + 1]!
    km += distanceKm(ax, ay, bx, by, width, height, radiusKm)
  }
  return km
}

/**
 * O ponto (POI) a ate `tol` pixels do mapa, para a ponta da estrada grudar
 * nele. Devolve a posicao na copia mais perto de (x, y).
 */
export function snapToPoi(
  x: number,
  y: number,
  pois: readonly Poi[],
  tol: number,
  width: number,
): { poi: Poi; x: number; y: number } | null {
  let best: { poi: Poi; x: number; y: number } | null = null
  let bestDist = tol
  for (const poi of pois) {
    const px = nearestCopy(poi.x, x, width)
    const d = Math.hypot(px - x, poi.y - y)
    if (d <= bestDist) {
      best = { poi, x: px, y: poi.y }
      bestDist = d
    }
  }
  return best
}

/**
 * Os slots de `layer` por onde a estrada passa, na ordem em que aparecem
 * (amostrando cada trecho a cada pixel). O 0 (sem dono) fica de fora.
 */
export function slotsAlong(points: RoadPoint[], layer: Uint16Array, width: number, height: number): number[] {
  const out: number[] = []
  const seen = new Set<number>()
  const visit = (x: number, y: number) => {
    const px = Math.floor(wrapX(x, width))
    const py = Math.floor(y)
    if (py < 0 || py >= height) return
    const slot = layer[py * width + px]!
    if (slot && !seen.has(slot)) {
      seen.add(slot)
      out.push(slot)
    }
  }
  if (points.length === 1) visit(points[0]![0], points[0]![1])
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, ay] = points[i]!
    const [bx, by] = points[i + 1]!
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay)))
    for (let k = 0; k <= steps; k++) visit(ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps)
  }
  return out
}

/** Os pontos (POI) que a estrada liga: nas pontas ou a ate `tol` pixels do traçado. */
export function poisAlong(points: RoadPoint[], pois: readonly Poi[], tol: number, width: number): Poi[] {
  return pois.filter((poi) => {
    const hit = nearestOnRoad(points, poi.x, poi.y, width)
    return hit !== null && hit.dist <= tol
  })
}

function round2(v: number): number {
  return Math.round(v * 100) / 100
}
