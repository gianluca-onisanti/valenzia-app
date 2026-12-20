/*
 * Continentes, regioes e sub-regioes. Cada nivel e uma camada propria: dentro
 * dele um pixel tem um dono so, entre niveis tudo se sobrepoe. Quem esta em
 * quem (hierarquia, paises de uma regiao) nao e guardado: sai da pintura,
 * como o dono de um ponto -- repintar ja muda a resposta.
 */
import { REGION_LEVELS, type RegionLevel } from '@valenzia/shared'

export { REGION_LEVELS }

/** Cores das regioes novas: tons de mapa-mundi escolar, claros e distintos. */
export const REGION_COLORS: Record<RegionLevel, string[]> = {
  continente: ['#e8c07a', '#a9cf8f', '#e39b8a', '#9fbfe0', '#d3a9d8', '#e8dc8a', '#8fd0c4', '#d9b08c'],
  regiao: ['#f0b98e', '#b5d98a', '#f2a3a8', '#a8c8ef', '#e2b6e6', '#f3e08f', '#9fdccd', '#e7c39b', '#c4c7f0', '#d6e6a0'],
  subregiao: ['#f4c9a8', '#c9e4a8', '#f6bcc0', '#bfd8f4', '#ecc8ee', '#f6e9ad', '#b9e6da', '#eed4b5', '#d5d7f5', '#e1eeb9'],
}

/** O nivel de cima (de quem este faz parte); continente nao tem. */
export function parentLevel(level: RegionLevel): RegionLevel | null {
  const i = REGION_LEVELS.indexOf(level)
  return i > 0 ? REGION_LEVELS[i - 1]! : null
}

export function childLevel(level: RegionLevel): RegionLevel | null {
  const i = REGION_LEVELS.indexOf(level)
  return i < REGION_LEVELS.length - 1 ? REGION_LEVELS[i + 1]! : null
}

/**
 * Faixas de zoom (em multiplos do mapa inteiro) em que o nome de cada nivel
 * aparece discreto no mapa normal: [comeca a surgir, firme, comeca a sumir, some].
 */
const HINT_BANDS: Record<RegionLevel, [number, number, number, number]> = {
  continente: [0, 0, 1.3, 1.7],
  regiao: [1.4, 1.8, 3.6, 4.4],
  subregiao: [3.3, 3.9, 6.5, 7.5],
}

/** O quanto o nome (e o contorno) de um nivel aparece neste zoom, de 0 a 1. */
export function regionHintAlpha(level: RegionLevel, zoomRel: number): number {
  const [a, b, c, d] = HINT_BANDS[level]
  const ease = (t: number) => {
    const k = t < 0 ? 0 : t > 1 ? 1 : t
    return k * k * (3 - 2 * k)
  }
  if (zoomRel < b) return b === a ? 1 : ease((zoomRel - a) / (b - a))
  if (zoomRel <= c) return 1
  return 1 - ease((zoomRel - c) / (d - c))
}

/** A partir de quanto da area de um filho ele conta como "dentro" do pai. */
export const INSIDE_SHARE = 0.05

export interface Share {
  slot: number
  km2: number
  /** Quanto da area do filho cai neste pai (0 a 1). */
  share: number
}

/**
 * Para cada slot de `child`, os slots de `parent` em que ele esta (a partir de
 * INSIDE_SHARE da area dele), do maior pedaco para o menor. `overlap` e o
 * resultado de slotOverlap(child, parent); `areas`, a area de cada filho.
 */
export function insideOf(
  overlap: Map<number, Map<number, number>>,
  areas: ReadonlyMap<number, number>,
  minShare = INSIDE_SHARE,
): Map<number, Share[]> {
  const out = new Map<number, Share[]>()
  for (const [slot, parents] of overlap) {
    const total = areas.get(slot) ?? 0
    if (total <= 0) continue
    const list: Share[] = []
    for (const [p, km2] of parents) {
      const share = km2 / total
      if (share >= minShare) list.push({ slot: p, km2, share })
    }
    list.sort((a, b) => b.km2 - a.km2)
    if (list.length) out.set(slot, list)
  }
  return out
}

/** O inverso: para cada pai, os filhos que estao nele. */
export function containing(inside: Map<number, Share[]>): Map<number, Share[]> {
  const out = new Map<number, Share[]>()
  for (const [child, parents] of inside) {
    for (const p of parents) {
      let list = out.get(p.slot)
      if (!list) out.set(p.slot, (list = []))
      list.push({ slot: child, km2: p.km2, share: p.share })
    }
  }
  for (const list of out.values()) list.sort((a, b) => b.km2 - a.km2)
  return out
}
