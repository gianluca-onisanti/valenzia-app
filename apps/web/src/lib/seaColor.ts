import type { Material, World } from '../types'

/**
 * Cor de mar: a da agua do mapa, para todos.
 *
 * Mar com cor livre acaba em oceano vermelho (literalmente), e azuis
 * sorteados um diferente do outro deixavam o mar manchado. O que separa um
 * mar do outro e o nome; a cor e sempre a da agua -- e quem muda a agua muda
 * todos os mares junto.
 */

/** Sem nenhum material liquido (corpo seco): um azul de mar. */
export const SEA_FALLBACK = '#5fa8d3'

/** A cor da agua: o primeiro material liquido. */
export function waterColor(materials: Material[]): string | undefined {
  return materials.find((m) => m.phase === 'liquid')?.color
}

/** A cor de qualquer mar deste mundo. */
export function seaColorOf(materials: Material[]): string {
  return waterColor(materials) ?? SEA_FALLBACK
}

/**
 * O mundo com todo mar na cor da agua. Devolve o proprio objeto se ja
 * estiver assim (para nao redesenhar a toa).
 */
export function withSeaWater<W extends Pick<World, 'materials' | 'territories'>>(world: W): W {
  const color = seaColorOf(world.materials)
  if (!world.territories.some((t) => t.kind === 'sea' && t.color !== color)) return world
  return {
    ...world,
    territories: world.territories.map((t) => (t.kind === 'sea' && t.color !== color ? { ...t, color } : t)),
  }
}
