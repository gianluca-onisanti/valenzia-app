import type { BiomeType } from './domain'

/**
 * Nome e cor de cada tipo de bioma. Fica no shared porque o editor (mapa,
 * globo, vizinhos) e o servidor (miniaturas do atlas) pintam com as mesmas
 * cores.
 */
export interface BiomeInfo {
  label: string
  color: string
}

export const BIOMES: Record<BiomeType, BiomeInfo> = {
  floresta: { label: 'Floresta', color: '#2f7a3e' },
  selva: { label: 'Selva', color: '#15603a' },
  deserto: { label: 'Deserto', color: '#e3c478' },
  pantano: { label: 'Pantano', color: '#5c6b3a' },
  montanha: { label: 'Montanha', color: '#8a8275' },
  colina: { label: 'Colina', color: '#a99a6d' },
  tundra: { label: 'Tundra', color: '#9fb3b8' },
  savana: { label: 'Savana', color: '#c7a94a' },
  geleira: { label: 'Geleira', color: '#dbeef5' },
  vulcanico: { label: 'Vulcanico', color: '#7a3b32' },
}
