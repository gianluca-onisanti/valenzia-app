import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

/**
 * O filtro das listas do painel: um botao so, que abre um popover com a busca
 * por nome, os filtros de dados daquela aba e a ordem. Fechado, ele ocupa uma
 * linha; os filtros ligados aparecem como etiquetas logo abaixo, cada uma com
 * o seu x.
 */

/** Um filtro de dados da aba (tipo, pais, origem...). */
export interface FilterField {
  key: string
  label: string
  /** O controle dentro do popover. */
  control: ReactNode
  /** Ligado: vira etiqueta abaixo do botao e conta no numero do botao. */
  active: boolean
  /** O texto da etiqueta: "Tipo: Lago". */
  summary: string
  clear: () => void
}

export interface SortOption<S extends string> {
  id: S
  label: string
}

/** Sem acento e sem caixa: "ozeria" acha "Ozéria". */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()
}

/** A ordem de cada aba fica guardada no navegador, uma por aba. */
export function useSavedSort<S extends string>(key: string, options: SortOption<S>[], fallback: S) {
  const storage = 'valenzia:ordem:' + key
  const [sort, setSort] = useState<S>(() => {
    const saved = localStorage.getItem(storage)
    return options.some((o) => o.id === saved) ? (saved as S) : fallback
  })
  return [
    sort,
    (next: S) => {
      setSort(next)
      localStorage.setItem(storage, next)
    },
  ] as const
}

/**
 * Fecha um popover ao clicar fora dele ou apertar Esc. `ref` e o que conta
 * como "dentro" (o botao junto com o popover).
 */
export function useDismiss(open: boolean, ref: RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close()
    }
    // O Esc fecha so o popover: sem parar aqui, ele chegaria ao editor (que
    // escuta na window) e fecharia a ficha junto.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      close()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
}

export function FilterBar<S extends string>(props: {
  query: string
  onQuery: (query: string) => void
  /** "Nome do país", "Nome do ponto ou do país"... */
  queryLabel: string
  fields?: FilterField[]
  sort: S
  sorts: SortOption<S>[]
  onSort: (sort: S) => void
  shown: number
  total: number
  /** "país", "países": para "38 países" e "12 de 38". */
  noun: [string, string]
}) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const fields = props.fields ?? []
  const on = fields.filter((f) => f.active)
  const count = on.length + (props.query.trim() ? 1 : 0)

  useDismiss(open, wrap, () => setOpen(false))

  const clearAll = () => {
    props.onQuery('')
    for (const f of on) f.clear()
  }
  const sortLabel = props.sorts.find((s) => s.id === props.sort)?.label

  return (
    <div className="filter-bar" ref={wrap}>
      <div className="filter-head">
        <button
          type="button"
          className={'filter-button' + (count ? ' filter-button--on' : '') + (open ? ' open' : '')}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          title="Filtrar e ordenar a lista"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M4 6h16M7 12h10M10 18h4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
          Filtros
          {count > 0 && <span className="filter-count">{count}</span>}
        </button>
        <span className="muted small filter-total">
          {count
            ? props.shown + ' de ' + props.total
            : props.total + ' ' + (props.total === 1 ? props.noun[0] : props.noun[1])}
          {sortLabel && ' · ' + sortLabel}
        </span>
      </div>

      {count > 0 && (
        <div className="filter-tags">
          {props.query.trim() && (
            <button type="button" className="filter-tag" onClick={() => props.onQuery('')} title="Tirar este filtro">
              “{props.query.trim()}” <span aria-hidden="true">×</span>
            </button>
          )}
          {on.map((f) => (
            <button key={f.key} type="button" className="filter-tag" onClick={f.clear} title="Tirar este filtro">
              {f.summary} <span aria-hidden="true">×</span>
            </button>
          ))}
          {count > 1 && (
            <button type="button" className="filter-tag filter-tag--clear" onClick={clearAll}>
              Limpar
            </button>
          )}
        </div>
      )}

      {open && (
        <div className="filter-pop" role="dialog" aria-label="Filtros da lista">
          <label className="filter-field">
            <span>Nome</span>
            <input
              type="search"
              autoFocus
              value={props.query}
              placeholder={props.queryLabel}
              onChange={(e) => props.onQuery(e.target.value)}
              onKeyDown={(e) => {
                // Esc com texto limpa a busca; sem texto, fecha o popover.
                if (e.key === 'Escape' && props.query) {
                  e.stopPropagation()
                  e.nativeEvent.stopImmediatePropagation()
                  props.onQuery('')
                }
                if (e.key === 'Enter') setOpen(false)
              }}
            />
          </label>

          {fields.map((f) => (
            <div key={f.key} className="filter-field">
              <span>{f.label}</span>
              {f.control}
            </div>
          ))}

          <div className="filter-field">
            <span>Ordenar por</span>
            <div className="filter-sorts" role="group" aria-label="Ordem da lista">
              {props.sorts.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={'chip' + (props.sort === s.id ? ' active' : '')}
                  aria-pressed={props.sort === s.id}
                  onClick={() => props.onSort(s.id)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <footer className="filter-foot">
            <span className="muted small">
              {props.shown} de {props.total}
            </span>
            <div className="spacer" />
            {count > 0 && (
              <button type="button" className="chip" onClick={clearAll}>
                Limpar filtros
              </button>
            )}
            <button type="button" className="chip active" onClick={() => setOpen(false)}>
              Pronto
            </button>
          </footer>
        </div>
      )}
    </div>
  )
}

/** Uma escolha unica em chips: "Todos", "Pintados", "Sem pintura". */
export function ChipChoice<V extends string>(props: {
  value: V
  options: { id: V; label: string }[]
  onChange: (value: V) => void
}) {
  return (
    <div className="chips">
      {props.options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={'chip' + (props.value === o.id ? ' active' : '')}
          aria-pressed={props.value === o.id}
          onClick={() => props.onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
