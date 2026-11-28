import { BIOMES } from '@valenzia/shared'
import type { BiomeType } from '../types'

/** Nome e cor de cada bioma: vem do shared (o servidor pinta com as mesmas). */
export { BIOMES }

export const BIOME_TYPES = Object.keys(BIOMES) as BiomeType[]

/** Cores sugeridas para novos paises, giradas em ordem. */
export const COUNTRY_COLORS = [
  '#d9796f',
  '#6fa8d9',
  '#8bc46a',
  '#c79ad4',
  '#d9b65f',
  '#5fc2b0',
  '#d98fb4',
  '#9aa5b5',
  '#c98a5a',
  '#7fb37a',
  '#b07fd4',
  '#d4c77f',
]

export const SEA_COLORS = [
  '#4f8fb5',
  '#3f7fa5',
  '#5fa0c2',
  '#6f8fb0',
  '#4a7f9a',
]

/** Zonas de atmosfera: tons quentes e palidos, para ler sobre o gas. */
export const ZONE_COLORS = [
  '#e0a96d',
  '#c77d5a',
  '#d9c27a',
  '#b5876a',
  '#e3d2b0',
  '#a8695a',
]
