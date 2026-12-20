/*
 * Perguntas de "onde" lidas da pintura, para as mencoes da historia: que
 * bioma encosta em qual, que agua toca um bioma, a agua mais perto de um
 * ponto, a distancia entre dois lugares. Nada disso e guardado: repintar ja
 * muda a resposta.
 */

/** Distancia na esfera (km) entre dois pixels do mapa equirretangular. */
export function distanceKm(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  width: number,
  height: number,
  radiusKm: number,
): number {
  const lon = (x: number) => (x / width) * Math.PI * 2
  const lat = (y: number) => Math.PI / 2 - (y / height) * Math.PI
  const la1 = lat(ay)
  const la2 = lat(by)
  const dLat = la2 - la1
  const dLon = lon(bx) - lon(ax)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2
  return 2 * radiusKm * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * Que slots de `a` encostam em quais slots de `b` -- lado a lado ou no
 * mesmo pixel, e a emenda lateral conta (o mapa da a volta). So entram os
 * slots de `b` marcados em `wanted` (ex.: so os mares).
 */
export function touchingSlots(
  a: Uint16Array,
  b: Uint16Array,
  width: number,
  height: number,
  wanted: Uint8Array,
): Map<number, Set<number>> {
  const pairs = new Set<number>()
  const add = (sa: number, sb: number) => {
    if (sa !== 0 && wanted[sb]) pairs.add(sa * 65536 + sb)
  }
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      const i = row + x
      const right = x < width - 1 ? i + 1 : row
      const down = y < height - 1 ? i + width : -1
      add(a[i], b[i])
      add(a[i], b[right])
      add(a[right], b[i])
      if (down >= 0) {
        add(a[i], b[down])
        add(a[down], b[i])
      }
    }
  }
  const out = new Map<number, Set<number>>()
  for (const key of pairs) {
    const sa = Math.floor(key / 65536)
    const sb = key % 65536
    const set = out.get(sa)
    if (set) set.add(sb)
    else out.set(sa, new Set([sb]))
  }
  return out
}

/**
 * O pixel mais perto de (x, y) cujo slot esta em `wanted`, procurando em
 * aneis quadrados ate `maxR` pixels (a emenda lateral conta). A distancia
 * horizontal encolhe com a latitude, como na esfera.
 */
export function nearestSlot(
  layer: Uint16Array,
  width: number,
  height: number,
  x: number,
  y: number,
  wanted: Uint8Array,
  maxR: number,
): { slot: number; x: number; y: number } | null {
  const cx = Math.floor(x)
  const cy = Math.max(0, Math.min(height - 1, Math.floor(y)))
  const squeeze = Math.max(0.05, Math.cos((Math.PI / 2) * Math.abs(1 - (2 * (cy + 0.5)) / height)))
  let best: { slot: number; x: number; y: number } | null = null
  let bestD = Infinity
  const look = (px: number, py: number) => {
    if (py < 0 || py >= height) return
    const wx = ((px % width) + width) % width
    const slot = layer[py * width + wx]
    if (!wanted[slot]) return
    const dx = (px - cx) * squeeze
    const dy = py - cy
    const d = dx * dx + dy * dy
    if (d < bestD) {
      bestD = d
      best = { slot, x: wx, y: py }
    }
  }
  for (let r = 0; r <= maxR; r++) {
    // Um anel mais longe ainda pode ter algo mais perto que o melhor so ate
    // o raio passar da distancia dele.
    if (best && r * Math.min(1, squeeze) > Math.sqrt(bestD)) break
    if (r === 0) {
      look(cx, cy)
      continue
    }
    for (let d = -r; d <= r; d++) {
      look(cx + d, cy - r)
      look(cx + d, cy + r)
    }
    for (let d = -r + 1; d <= r - 1; d++) {
      look(cx - r, cy + d)
      look(cx + r, cy + d)
    }
  }
  return best
}

/** "42 km", "1.234 km", "0,8 km". */
export function formatDistance(km: number): string {
  if (km < 10) return km.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' km'
  return Math.round(km).toLocaleString('pt-BR') + ' km'
}

/** As perguntas que a ficha faz ao mapa aberto (ver MapEditor). */
export interface Places {
  /** O slot do bioma no pixel (0 = nenhum). */
  biomeAt: (x: number, y: number) => number
  /** Bioma -> biomas que encostam nele. Medido uma vez por pintura. */
  biomeNeighbors: () => Map<number, Set<number>>
  /** Bioma -> aguas (slots de mar) que tocam nele. */
  biomeWaters: () => Map<number, Set<number>>
  /** A agua mais perto do pixel, e a que distancia. */
  nearestWater: (x: number, y: number) => { slot: number; km: number } | null
  distanceKm: (ax: number, ay: number, bx: number, by: number) => number
}
