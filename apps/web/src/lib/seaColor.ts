import type { Material } from '@valenzia/shared'
import { hexToRgb } from './layers'

/**
 * Cor de mar: sempre um azul perto da agua do mapa, sorteado.
 *
 * Mar com cor livre acaba em oceano vermelho (literalmente). Aqui o tom e
 * sorteado numa faixa estreita de azuis em volta da cor da agua: dois mares
 * vizinhos se distinguem, mas nenhum foge do mar.
 */

/** O matiz do azul quando a agua nao e azul (lava, metano...), em graus. */
const DEFAULT_HUE = 205
/** Quanto o matiz pode variar para cada lado. */
const HUE_SPREAD = 12
const SAT = [0.5, 0.82] as const
const LIGHT = [0.6, 0.78] as const
/** Distancia (RGB) a partir da qual dois azuis ja se distinguem lado a lado. */
const DISTINCT = 30
const TRIES = 40

/** A cor da agua: o primeiro material liquido. */
export function waterColor(materials: Material[]): string | undefined {
  return materials.find((m) => m.phase === 'liquid')?.color
}

/** O centro da faixa: o matiz da agua, se ela for azulada; senao um azul de mar. */
export function seaHue(water?: string): number {
  if (!water) return DEFAULT_HUE
  const [h, s] = rgbToHsl(hexToRgb(water))
  return s > 0.15 && h >= 175 && h <= 240 ? h : DEFAULT_HUE
}

/**
 * Um azul novo para um mar. Entre varios sorteados na faixa, fica um que se
 * distingue dos mares que ja existem (e da propria agua); se nenhum der,
 * o que mais se afasta deles.
 */
export function seaColor(taken: string[], water?: string, random: () => number = Math.random): string {
  const hue = seaHue(water)
  const others = [...taken, ...(water ? [water] : [])].map(hexToRgb)
  let best = ''
  let bestDist = -1
  const good: string[] = []
  for (let i = 0; i < TRIES; i++) {
    const h = hue + (random() * 2 - 1) * HUE_SPREAD
    const s = SAT[0] + random() * (SAT[1] - SAT[0])
    const l = LIGHT[0] + random() * (LIGHT[1] - LIGHT[0])
    const rgb = hslToRgb(h, s, l)
    const hex = toHex(rgb)
    const dist = others.length ? Math.min(...others.map((o) => distance(o, rgb))) : Infinity
    if (dist >= DISTINCT) good.push(hex)
    if (dist > bestDist) {
      bestDist = dist
      best = hex
    }
  }
  // Entre os que ja se distinguem, qualquer um: sem puxar sempre para a ponta da faixa.
  return good.length ? good[Math.floor(random() * good.length)] : best
}

/** O azul esta na faixa de mar desta agua? */
export function isSeaBlue(hex: string, water?: string): boolean {
  const [h, s, l] = rgbToHsl(hexToRgb(hex))
  const hue = seaHue(water)
  return (
    Math.abs(h - hue) <= HUE_SPREAD + 0.5 &&
    s >= SAT[0] - 0.01 &&
    s <= SAT[1] + 0.01 &&
    l >= LIGHT[0] - 0.01 &&
    l <= LIGHT[1] + 0.01
  )
}

/** Dois azuis que, lado a lado, se confundem. */
export function tooClose(a: string, b: string): boolean {
  return distance(hexToRgb(a), hexToRgb(b)) < DISTINCT
}

function distance(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

function toHex([r, g, b]: [number, number, number]): string {
  return '#' + [r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')
}

export function rgbToHsl([r, g, b]: [number, number, number]): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0)
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  return [h * 60, s, l]
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0) * 255, f(8) * 255, f(4) * 255]
}
