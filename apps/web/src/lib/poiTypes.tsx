import type { PoiType } from '../types'

interface PoiTypeInfo {
  label: string
  color: string
  /** Glifo dentro do pino, em viewBox 24x24 centrado em (12,12). */
  glyph: React.ReactNode
  /**
   * O simbolo de atlas, em viewBox 12x12 centrado em (6,6): e o que o mapa
   * mostra. O pino com o glifo fica para o ponto selecionado.
   */
  mark: React.ReactNode
  /** Simbolo feito de tracos (sem preenchimento): ganha o contorno por baixo. */
  stroked?: boolean
  /** Lado do simbolo no mapa, em pixels de tela. */
  size: number
  /**
   * Importancia: 1 aparece de longe, 3 so de perto. Tambem decide quem fica
   * quando dois pontos se encostam.
   */
  tier: 1 | 2 | 3
}

export const POI_TYPES: Record<PoiType, PoiTypeInfo> = {
  capital: {
    label: 'Capital',
    color: '#f2b705',
    glyph: (
      <path d="M12 4.5l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L4.8 9.8l5-.7z" />
    ),
    mark: (
      <>
        <circle className="poi-mark-ring" cx="6" cy="6" r="5.4" />
        <path className="poi-mark-star" transform="scale(.5)" d="M12 4.5l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L4.8 9.8l5-.7z" />
      </>
    ),
    size: 15,
    tier: 1,
  },
  cidade: {
    label: 'Cidade',
    color: '#e8e3d8',
    glyph: (
      <>
        <rect x="6" y="11" width="5" height="8" rx="0.5" />
        <rect x="13" y="7" width="5" height="12" rx="0.5" />
      </>
    ),
    mark: <circle cx="6" cy="6" r="4" />,
    size: 11,
    tier: 2,
  },
  vila: {
    label: 'Vila',
    color: '#c9bfa8',
    glyph: <path d="M12 6l6 5.5h-2.5V18h-7v-6.5H6z" />,
    mark: <circle cx="6" cy="6" r="2.8" />,
    size: 9,
    tier: 3,
  },
  porto: {
    label: 'Porto',
    color: '#6fc0d6',
    glyph: (
      <>
        <circle cx="12" cy="6" r="2" />
        <path d="M11 9h2v9h-2z" />
        <path
          d="M6 13a6 6 0 0012 0"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </>
    ),
    mark: (
      <>
        <circle cx="6" cy="2.6" r="1.3" />
        <path d="M6 4v7M3.5 5.6h5M1.8 7.4a4.2 4.2 0 008.4 0" />
      </>
    ),
    stroked: true,
    size: 12,
    tier: 2,
  },
  fortaleza: {
    label: 'Fortaleza',
    color: '#b0b7c3',
    glyph: <path d="M5 8h3v2h2V8h4v2h2V8h3v11H5zm3 6h8v5H8z" />,
    mark: <rect x="2.4" y="2.4" width="7.2" height="7.2" />,
    size: 11,
    tier: 2,
  },
  ruina: {
    label: 'Ruína',
    color: '#9a8f7d',
    glyph: (
      <>
        <path d="M6 19V9l3-2v12z" />
        <path d="M11 19v-7l3 2v5z" />
        <path d="M16 19V6l3 3v10z" />
      </>
    ),
    mark: <path d="M2.8 2.8l6.4 6.4M9.2 2.8l-6.4 6.4" />,
    stroked: true,
    size: 10,
    tier: 3,
  },
  masmorra: {
    label: 'Masmorra',
    color: '#8e6bb5',
    glyph: <path d="M12 5c4 0 7 3 7 7v7h-4v-6a3 3 0 00-6 0v6H5v-7c0-4 3-7 7-7z" />,
    mark: <path d="M6 1.4L10.6 6 6 10.6 1.4 6z" />,
    size: 11,
    tier: 3,
  },
  templo: {
    label: 'Templo',
    color: '#d9a0c0',
    glyph: (
      <>
        <path d="M12 4l8 5H4z" />
        <path d="M6 11h2v6H6zM11 11h2v6h-2zM16 11h2v6h-2z" />
        <path d="M4 18h16v2H4z" />
      </>
    ),
    mark: <path d="M6 1.6l4.8 8.6H1.2z" />,
    size: 11,
    tier: 3,
  },
  marco: {
    label: 'Marco',
    color: '#e0785c',
    glyph: <path d="M12 4l7 8-7 8-7-8z" />,
    mark: <path d="M6 2.2L9.8 6 6 9.8 2.2 6z" />,
    stroked: true,
    size: 10,
    tier: 3,
  },
}

export const POI_TYPE_LIST = Object.keys(POI_TYPES) as PoiType[]

/**
 * A partir de quanto zoom cada nivel de ponto aparece, em vezes o mapa
 * inteiro (1 = o enquadramento inicial): capitais, depois cidades, portos e
 * fortalezas, depois o resto. Vale igual em qualquer tela e corpo, no mapa
 * e no globo.
 */
export const POI_TIER_ZOOM = [1.6, 3, 5] as const

/** Quantos niveis aparecem em um zoom (em vezes o enquadramento inicial). */
export function poiTiersAt(zoomRel: number): number {
  return POI_TIER_ZOOM.filter((z) => zoomRel >= z).length
}

/**
 * A ordem de importancia: nivel, depois a ordem da lista. Menor ganha
 * (capital antes de cidade, cidade antes de vila).
 */
export function poiRank(type: PoiType): number {
  return POI_TYPES[type].tier * 100 + POI_TYPE_LIST.indexOf(type)
}

/**
 * O simbolo de atlas de um tipo de ponto: na cor do tipo, com contorno
 * escuro e halo claro, legivel sobre qualquer cor de pais ou bioma.
 */
export function PoiMark({ type, size }: { type: PoiType; size?: number }) {
  const info = POI_TYPES[type]
  const side = size ?? info.size
  return (
    <svg
      className={'poi-mark' + (info.stroked ? ' poi-mark--stroked' : '')}
      width={side}
      height={side}
      viewBox="0 0 12 12"
      style={{ color: info.color }}
      aria-hidden="true"
    >
      {info.stroked && <g className="poi-mark-under">{info.mark}</g>}
      <g className="poi-mark-body">{info.mark}</g>
    </svg>
  )
}
