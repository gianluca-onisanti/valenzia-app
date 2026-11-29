import { rectOf, type Journal, type Keep, type MapBase, type Stencil } from './layers'
import type { Rect } from '../types'

/**
 * Pintura direto na esfera.
 *
 * O mapa continua equirretangular: a esfera so muda **onde** cada carimbo cai
 * nos mesmos arrays do editor. Um disco na esfera vira, no mapa plano, uma
 * mancha que se alarga perto dos polos (1/cos da latitude) e da a volta no
 * antimeridiano -- exatamente o que o pincel plano nao consegue fazer.
 *
 * Tudo aqui anota no mesmo Journal e respeita o mesmo estencil e a mesma
 * protecao de vizinhos do pincel plano: desfazer, arrumacao do terreno,
 * medidas e rascunho seguem iguais.
 */

/** A tinta armada, do jeito que o editor a entrega. */
export interface Ink {
  target: Uint16Array
  base: MapBase
  value: number
  allowed: Stencil
  journal: Journal
  keep: Keep
}

/** Area mexida: cresce a cada pixel trocado. */
class Dirty {
  rect: Rect | null = null
  add(x: number, y: number) {
    const r = this.rect
    if (!r) this.rect = rectOf(x, y, x, y)
    else {
      if (x < r.x0) r.x0 = x
      if (x > r.x1) r.x1 = x
      if (y < r.y0) r.y0 = y
      if (y > r.y1) r.y1 = y
    }
  }
}

/** Troca um pixel se a tinta pode pegar ali. */
function put(ink: Ink, i: number, x: number, y: number, dirty: Dirty) {
  const { target, base, value, allowed, journal, keep } = ink
  const current = target[i]
  if (current === value) return
  if (allowed !== null && (base.phaseBit[base.terrain[i]] & allowed) === 0) return
  if (keep !== null && current !== 0 && current !== keep) return
  journal.record(i, current)
  target[i] = value
  dirty.add(x, y)
}

/** Latitude do centro da linha y, em radianos. */
export function rowLat(y: number, height: number): number {
  return Math.PI / 2 - ((y + 0.5) / height) * Math.PI
}

/** Raio angular minimo: menos que isso, o disco cairia entre os pixels. */
function minRho(base: MapBase) {
  return (0.75 * Math.PI) / base.height
}

/**
 * Carimba um disco de raio angular `rho` em volta de (lon0, lat0), em
 * radianos. Para cada linha do mapa dentro do alcance, a meia-largura em
 * longitude sai da lei dos cossenos da esfera:
 *
 *   cos(dlon) = (cos rho - sin lat * sin lat0) / (cos lat * cos lat0)
 *
 * Se o disco engole o polo, a linha inteira e pintada; se o trecho passa do
 * antimeridiano, ele continua do outro lado do mapa.
 */
export function stampSphericalDisc(ink: Ink, lon0: number, lat0: number, rho: number): Rect | null {
  const { width, height } = ink.base
  const r = Math.max(rho, minRho(ink.base))
  const dirty = new Dirty()
  const sin0 = Math.sin(lat0)
  const cos0 = Math.cos(lat0)
  const cosR = Math.cos(r)
  // Linhas cujo centro pode cair no disco.
  const top = Math.max(0, Math.floor(((Math.PI / 2 - (lat0 + r)) / Math.PI) * height - 0.5))
  const bottom = Math.min(height - 1, Math.ceil(((Math.PI / 2 - (lat0 - r)) / Math.PI) * height - 0.5))
  const pxPerRad = width / (Math.PI * 2)

  for (let y = top; y <= bottom; y++) {
    const lat = rowLat(y, height)
    const den = Math.cos(lat) * cos0
    const num = cosR - Math.sin(lat) * sin0
    let half: number
    if (den <= 1e-12) {
      // Linha (ou centro) colada no polo: ou pega tudo, ou nada.
      if (num > 0) continue
      half = Math.PI
    } else {
      const c = num / den
      if (c >= 1) continue
      half = c <= -1 ? Math.PI : Math.acos(c)
    }
    const row = y * width
    if (half >= Math.PI) {
      for (let x = 0; x < width; x++) put(ink, row + x, x, y, dirty)
      continue
    }
    // Centros de pixel dentro de [lon0 - half, lon0 + half].
    const center = (lon0 + Math.PI) * pxPerRad - 0.5
    const x0 = Math.ceil(center - half * pxPerRad)
    const x1 = Math.floor(center + half * pxPerRad)
    for (let k = x0; k <= x1; k++) {
      const x = ((k % width) + width) % width
      put(ink, row + x, x, y, dirty)
    }
  }
  return dirty.rect
}

function unionInto(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b
  if (!b) return a
  return rectOf(Math.min(a.x0, b.x0), Math.min(a.y0, b.y0), Math.max(a.x1, b.x1), Math.max(a.y1, b.y1))
}

/** (lon, lat) -> vetor unitario. */
function toVec(lon: number, lat: number): [number, number, number] {
  const c = Math.cos(lat)
  return [c * Math.cos(lon), Math.sin(lat), c * Math.sin(lon)]
}

/**
 * Liga dois pontos do mouse por grande circulo, carimbando a cada meio raio.
 * Uma reta no mapa plano entortaria perto dos polos; o grande circulo e o
 * caminho que a mao fez na esfera.
 */
export function stampSphericalStroke(
  ink: Ink,
  from: [number, number],
  to: [number, number],
  rho: number,
): Rect | null {
  const a = toVec(from[0], from[1])
  const b = toVec(to[0], to[1])
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
  const angle = Math.acos(dot)
  const r = Math.max(rho, minRho(ink.base))
  const steps = Math.max(1, Math.ceil(angle / (r * 0.5)))
  const sinA = Math.sin(angle)
  let dirty: Rect | null = null
  for (let s = 1; s <= steps; s++) {
    const t = s / steps
    let v: [number, number, number]
    if (sinA < 1e-9) v = b
    else {
      const wa = Math.sin((1 - t) * angle) / sinA
      const wb = Math.sin(t * angle) / sinA
      v = [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb]
    }
    const lat = Math.asin(Math.max(-1, Math.min(1, v[1])))
    const lon = Math.atan2(v[2], v[0])
    dirty = unionInto(dirty, stampSphericalDisc(ink, lon, lat, rho))
  }
  return dirty
}
