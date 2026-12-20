import { REGION_LEVELS } from '@valenzia/shared'
import type { CutMode, PaintLayer, RegionLevel, Tool } from '../types'

export interface ToolInfo {
  id: Tool
  label: string
  hint: string
  shortcut: string
  icon: React.ReactNode
}

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
}

export const TOOLS: ToolInfo[] = [
  {
    id: 'move',
    label: 'Mover',
    hint: 'Só arrasta o mapa. Nada no mundo é alterado',
    shortcut: 'M',
    icon: (
      <g {...stroke}>
        <path d="M12 3v18M3 12h18" />
        <path d="M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5" />
        <path d="M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l2.5 2.5" />
      </g>
    ),
  },
  {
    id: 'select',
    label: 'Selecionar',
    hint: 'Clique para abrir a ficha do que estiver embaixo',
    shortcut: 'V',
    icon: <path d="M6 3l12.5 6.8-5.3 1.7-1.8 5.4z" fill="currentColor" />,
  },
  {
    id: 'bucket',
    label: 'Balde',
    hint: 'Preenche a massa de terra inteira num clique',
    shortcut: 'G',
    icon: (
      <>
        <path
          d="M11 3l8 8-7.5 7.5a1.5 1.5 0 01-2.1 0L4 13.1a1.5 1.5 0 010-2.1z"
          fill="currentColor"
        />
        <path d="M8 6L6 4" {...stroke} />
        <path
          d="M20.5 15c.9 1.5 1.5 2.5 1.5 3.2a1.5 1.5 0 11-3 0c0-.7.6-1.7 1.5-3.2z"
          fill="currentColor"
        />
      </>
    ),
  },
  {
    id: 'lasso',
    label: 'Laço',
    hint: 'Desenhe uma volta fechada: o miolo vira território',
    shortcut: 'L',
    icon: (
      <g {...stroke}>
        <ellipse cx="12" cy="9.5" rx="8" ry="5.5" strokeDasharray="3.2 2.6" />
        <path d="M8.5 14.4c-.6 2.2.2 3.9 1.8 4.6" />
        <circle cx="11" cy="20" r="1.6" fill="currentColor" stroke="none" />
      </g>
    ),
  },
  {
    id: 'cut',
    label: 'Cortar',
    hint: 'Solta do dono o que for cortado: a área (ou a racha) vira terra livre',
    shortcut: 'C',
    icon: (
      <g {...stroke}>
        <circle cx="6.5" cy="17.5" r="2.6" />
        <circle cx="17.5" cy="17.5" r="2.6" />
        <path d="M8.4 15.6L18 4M15.6 15.6L6 4" />
      </g>
    ),
  },
  {
    id: 'brush',
    label: 'Pincel',
    hint: 'Pinta a mão livre. [ e ] mudam o tamanho',
    shortcut: 'B',
    icon: (
      <>
        <path d="M14.5 4.5l5 5-7.8 7.8-5-5z" fill="currentColor" />
        <path
          d="M6.2 13.8c-1.9.2-3 1.6-3 3.4 0 1.2-.5 2-1.2 2.6 2.8.6 6.4-.2 7.1-3z"
          fill="currentColor"
        />
      </>
    ),
  },
  {
    id: 'road',
    label: 'Estrada',
    hint: 'Clique a cada curva; Enter ou duplo clique termina. Com uma estrada selecionada, arraste os vértices',
    shortcut: 'T',
    icon: (
      <g {...stroke}>
        <path d="M3.5 19c3-1 3.5-5 7-6.5s6.5 0 9.5-6" strokeDasharray="3 2.4" />
        <circle cx="3.5" cy="19" r="1.4" fill="currentColor" stroke="none" />
        <circle cx="20" cy="6.5" r="1.4" fill="currentColor" stroke="none" />
      </g>
    ),
  },
]

export const TOOL_BY_ID = new Map(TOOLS.map((t) => [t.id, t]))

/**
 * O gesto da ferramenta: uma volta (o laco e o corte de area), um traco (o
 * pincel e a racha) ou nenhum (as outras). Mapa e globo leem daqui.
 */
export function gestureOf(tool: Tool, cutMode: CutMode): 'area' | 'stroke' | null {
  if (tool === 'lasso' || (tool === 'cut' && cutMode === 'area')) return 'area'
  if (tool === 'brush' || (tool === 'cut' && cutMode === 'line')) return 'stroke'
  return null
}

/**
 * O que o Cortar solta: os biomas, com um bioma armado; as marcas de relevo,
 * no modo Relevo; senao os territorios (paises, mares, zonas). O terreno nao
 * se corta -- todo pixel e de algum material.
 */
export function cutLayer(paintLayer: PaintLayer): 'territory' | 'biome' | 'relief' | RegionLevel {
  if (paintLayer === 'biome' || paintLayer === 'relief') return paintLayer
  if (isRegionLayer(paintLayer)) return paintLayer
  return 'territory'
}

/** A camada e de um nivel de regiao (continente, regiao, sub-regiao)? */
export function isRegionLayer(layer: PaintLayer): layer is RegionLevel {
  return (REGION_LEVELS as readonly string[]).includes(layer)
}
