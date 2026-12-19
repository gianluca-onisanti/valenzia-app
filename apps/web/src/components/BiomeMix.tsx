import { useRef, useState, type CSSProperties } from 'react'
import type { BiomeType } from '../types'
import { BIOMES } from '../lib/biomes'
import { useDismiss } from './ListFilters'

/**
 * A mistura de biomas de um territorio numa barra so. A legenda fica
 * recolhida: abre num popover, com todos os tipos. Com tipos demais, os
 * pequenos se juntam num "Outros" na barra (o popover continua com todos).
 */

/** Quantos tipos a barra mostra antes de juntar o resto em "Outros". */
const MAX_SEGMENTS = 7
/** Tipo com menos que isso do total vai para "Outros" quando ha tipos demais. */
const MIN_SHARE = 0.03

function percent(part: number, whole: number) {
  if (!whole) return '0%'
  const p = (100 * part) / whole
  return p < 0.1 ? '<0,1%' : p.toFixed(1).replace('.', ',') + '%'
}

export function BiomeMix(props: {
  /** Area de cada tipo (km2 ou pixels: so a proporcao importa). */
  mix: [BiomeType, number][]
  /** O territorio inteiro, na mesma unidade: a sobra e "sem bioma". */
  whole: number
  /** Quantas areas de bioma ha (o numero que aparece ao lado do titulo). */
  areas: number
  title?: string
  /** A legenda abre para cima (a barra fica no rodape). */
  up?: boolean
}) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  useDismiss(open, wrap, () => setOpen(false))
  /**
   * A legenda e posicionada pela tela (fixed): a barra mora em areas com
   * rolagem propria (o topo da ficha, o rodape do recorte), que cortariam um
   * popover posicionado dentro delas.
   */
  const [at, setAt] = useState<CSSProperties>({})
  const toggle = () => {
    const box = wrap.current?.getBoundingClientRect()
    if (box) {
      const right = window.innerWidth - box.right
      setAt(
        props.up
          ? { bottom: window.innerHeight - box.top + 4, right }
          : { top: box.bottom + 4, right },
      )
    }
    setOpen((v) => !v)
  }

  const mix = [...props.mix].sort((a, b) => b[1] - a[1])
  const covered = mix.reduce((sum, [, v]) => sum + v, 0)
  const whole = Math.max(props.whole, covered)
  const many = mix.length > MAX_SEGMENTS
  const kept = many ? mix.filter(([, v], i) => i < MAX_SEGMENTS - 1 && v / whole >= MIN_SHARE) : mix
  const others = mix.slice(kept.length)
  const othersArea = others.reduce((sum, [, v]) => sum + v, 0)
  const rest = whole - covered

  return (
    <div className={'biome-mix' + (props.up ? ' biome-mix--up' : '')} ref={wrap}>
      <div className="biome-mix-head">
        <span className="section-title">
          {props.title ?? 'Biomas'} <span className="badge">{props.areas}</span>
        </span>
        <span className="muted small">
          {mix.length} {mix.length === 1 ? 'tipo' : 'tipos'}
        </span>
        <div className="spacer" />
        {mix.length > 0 && (
          <button
            type="button"
            className={'chip biome-mix-toggle' + (open ? ' active' : '')}
            aria-expanded={open}
            onClick={toggle}
          >
            Legenda
          </button>
        )}
      </div>

      {mix.length > 0 && (
        <div className="mix-bar" role="img" aria-label="Mistura de biomas">
          {kept.map(([type, v]) => (
            <span
              key={type}
              style={{ background: BIOMES[type].color, flexGrow: v }}
              title={BIOMES[type].label + ' · ' + percent(v, whole)}
            />
          ))}
          {othersArea > 0 && (
            <span
              className="mix-bar-others"
              style={{ flexGrow: othersArea }}
              title={'Outros ' + others.length + ' tipos · ' + percent(othersArea, whole)}
            />
          )}
          {rest > 0.001 * whole && (
            <span
              className="mix-bar-rest"
              style={{ flexGrow: rest }}
              title={'Sem bioma · ' + percent(rest, whole)}
            />
          )}
        </div>
      )}

      {open && (
        <div className="biome-mix-pop" style={at} role="dialog" aria-label="Legenda dos biomas">
          <ul>
            {mix.map(([type, v]) => (
              <li key={type}>
                <span className="dot" style={{ background: BIOMES[type].color }} />
                <span className="biome-mix-name">{BIOMES[type].label}</span>
                <span className="muted">{percent(v, whole)}</span>
              </li>
            ))}
            {rest > 0.001 * whole && (
              <li>
                <span className="dot mix-dot-rest" />
                <span className="biome-mix-name">Sem bioma</span>
                <span className="muted">{percent(rest, whole)}</span>
              </li>
            )}
          </ul>
          {others.length > 0 && (
            <p className="muted small">
              Na barra, os {others.length} tipos menores aparecem juntos como "Outros".
            </p>
          )}
        </div>
      )}
    </div>
  )
}
