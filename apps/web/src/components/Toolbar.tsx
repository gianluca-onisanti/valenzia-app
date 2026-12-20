import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { REGION_LEVELS, type RegionLevel } from '@valenzia/shared'
import type { ViewMode, ViewOptions } from '../lib/layers'
import type { PoiType } from '../types'
import { POI_TYPES, POI_TYPE_LIST, PoiMark } from '../lib/poiTypes'

interface ToolbarProps {
  worldName: string
  /** O planeta que este corpo orbita, quando ele e uma lua. */
  parent: { id: string; name: string } | null
  onOpenSettings: () => void
  /** No terreno nao ha apagar: todo pixel e de algum material. */
  canErase: boolean
  /** O que a ferramenta vai aplicar, para ninguem pintar no escuro. */
  activeLabel: string | null
  activeColor: string | null
  view: ViewOptions
  onView: (view: ViewOptions) => void
  showLabels: boolean
  onToggleLabels: () => void
  showGuides: boolean
  onToggleGuides: () => void
  /** Ja ha altitude gerada: da para sombrear o relevo nas vistas normais. */
  canShadeRelief: boolean
  showPois: boolean
  onTogglePois: () => void
  /** Os tipos de ponto que aparecem no mapa e no globo (submenu de Pontos). */
  visiblePoiTypes: Set<PoiType>
  onTogglePoiType: (type: PoiType) => void
  onSetPoiTypes: (types: PoiType[]) => void
  erasing: boolean
  onToggleErasing: () => void
  globe: boolean
  onToggleGlobe: () => void
  /** Visualizacao x edicao: um modo so para o mapa e o globo. */
  editing: boolean
  onToggleEditing: () => void
  /** O modo Relevo (so editando): marcar o relevo e gerar altitude e clima. */
  relief: boolean
  onToggleRelief: () => void
  dirty: boolean
  status: string | null
  busy: boolean
  canUndo: boolean
  onUndo: () => void
  onSave: () => void
  onExport: () => void
  onImport: (file: File) => void
  onFit: () => void
}

const VIEWS: { id: ViewMode; label: string; hint: string }[] = [
  {
    id: 'biomas',
    label: 'Biomas',
    hint: 'Só as cores dos biomas, com as fronteiras por cima (1)',
  },
  { id: 'politica', label: 'Política', hint: 'Só as cores dos países e das águas (2)' },
  { id: 'mista', label: 'Mista', hint: 'Bioma em hachura sobre a cor do país (3)' },
  {
    id: 'regioes',
    label: 'Regiões',
    hint: 'Continentes, regiões e sub-regiões, como um mapa-múndi (4)',
  },
]

const LEVEL_SHORT: Record<RegionLevel, string> = {
  continente: 'Continentes',
  regiao: 'Regiões',
  subregiao: 'Sub-regiões',
}

export function Toolbar(props: ToolbarProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [poiMenu, setPoiMenu] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) setPoiMenu(false)
    if (!menuOpen) return
    const onDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    // O Esc fecha so o menu, sem chegar ao editor (que escuta na window).
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  return (
    <header className="toolbar">
      <Link className="icon-button" to="/atlas" title="Voltar ao atlas">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M14 5l-7 7 7 7"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </Link>
      <nav className="crumbs" aria-label="Onde estou">
        {props.parent && (
          <>
            <Link to={'/atlas/' + props.parent.id} className="crumb">
              {props.parent.name}
            </Link>
            <span className="crumb-sep">›</span>
          </>
        )}
        <strong className="brand">{props.worldName}</strong>
      </nav>
      <button
        className="icon-button"
        title="Dados do corpo: nome, tamanho, órbita"
        onClick={props.onOpenSettings}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="12" cy="12" r="3.2" />
            <path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" />
          </g>
        </svg>
      </button>

      <button
        className={'edit-toggle' + (props.editing ? ' active' : '')}
        aria-pressed={props.editing}
        title={
          props.editing
            ? 'Voltar a só visualizar: navegar e ler as fichas'
            : 'Editar: ferramentas, fichas e pontos (no mapa e no globo)'
        }
        onClick={props.onToggleEditing}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" strokeLinecap="round">
            <path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z" />
            <path d="M14 8l3 3" />
          </g>
        </svg>
        {props.editing ? 'Editando' : 'Editar'}
      </button>

      {props.editing && (
        <button
          className={'relief-toggle' + (props.relief ? ' active' : '')}
          aria-pressed={props.relief}
          title={
            props.relief
              ? 'Sair do modo Relevo (R)'
              : 'Relevo: marque montanhas, planaltos, fossas... e gere altitude, clima e biomas (R)'
          }
          onClick={props.onToggleRelief}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <g fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" strokeLinecap="round">
              <path d="M2.5 19.5l6.5-11 4 6.5 2.5-3.5 6 8z" />
              <path d="M7.4 11.2l1.6 1.3 1.4-1.4" />
            </g>
          </svg>
          Relevo
        </button>
      )}

      {props.editing && props.activeLabel && (
        <div className="active-paint" title="O que a ferramenta vai aplicar">
          <span className="dot" style={{ background: props.activeColor ?? '#888' }} />
          <span className="small">{props.activeLabel}</span>
        </div>
      )}

      {props.editing && props.canErase && (
        <button
          className={'chip' + (props.erasing ? ' active' : '')}
          title="Apagar em vez de pintar (E). O laço, o pincel e o balde é que marcam a área."
          onClick={props.onToggleErasing}
        >
          Apagar
        </button>
      )}

      <div className="spacer" />

      {props.status && <span className="status">{props.status}</span>}

      <SaveState dirty={props.dirty} busy={props.busy} onSave={props.onSave} />

      <div className="segmented">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            className={props.view.mode === v.id ? 'active' : ''}
            title={v.hint}
            onClick={() => props.onView({ ...props.view, mode: v.id })}
          >
            {v.label}
          </button>
        ))}
      </div>

      {props.view.mode === 'regioes' && (
        <div className="segmented segmented--small" role="radiogroup" aria-label="Nível das regiões">
          {REGION_LEVELS.map((level) => (
            <button
              key={level}
              role="radio"
              aria-checked={(props.view.regionLevel ?? 'continente') === level}
              className={(props.view.regionLevel ?? 'continente') === level ? 'active' : ''}
              onClick={() => props.onView({ ...props.view, regionLevel: level })}
            >
              {LEVEL_SHORT[level]}
            </button>
          ))}
        </div>
      )}

      <button
        className={'icon-button' + (props.globe ? ' active' : '')}
        title="Ver como globo"
        aria-pressed={props.globe}
        onClick={props.onToggleGlobe}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="12" cy="12" r="9" />
            <ellipse cx="12" cy="12" rx="4" ry="9" />
            <path d="M3 12h18M4.6 7h14.8M4.6 17h14.8" />
          </g>
        </svg>
      </button>

      <div className="menu-wrap" ref={menuRef}>
        <button
          className="icon-button"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title="Mais opções"
          onClick={() => setMenuOpen((v) => !v)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="5" r="1.9" />
            <circle cx="12" cy="12" r="1.9" />
            <circle cx="12" cy="19" r="1.9" />
          </svg>
        </button>

        {menuOpen && (
          <div className="menu" role="menu">
            <button
              role="menuitem"
              disabled={!props.canUndo || !props.editing}
              onClick={() => {
                props.onUndo()
                setMenuOpen(false)
              }}
            >
              <span>Desfazer</span>
              <kbd>Ctrl+Z</kbd>
            </button>
            <button
              role="menuitem"
              disabled={!props.dirty || props.busy}
              onClick={() => {
                props.onSave()
                setMenuOpen(false)
              }}
            >
              <span>{props.busy ? 'Salvando...' : props.dirty ? 'Salvar' : 'Salvo'}</span>
            </button>
            <button
              role="menuitem"
              onClick={() => {
                props.onExport()
                setMenuOpen(false)
              }}
            >
              <span>Exportar</span>
            </button>
            <button
              role="menuitem"
              disabled={!props.editing}
              title={props.editing ? undefined : 'Importar substitui o mundo: ligue Editar'}
              onClick={() => fileRef.current?.click()}
            >
              <span>Importar</span>
            </button>

            <hr />

            <button
              role="menuitem"
              onClick={() => {
                props.onFit()
                setMenuOpen(false)
              }}
            >
              <span>Enquadrar o mapa</span>
            </button>

            <hr />

            <label className="menu-toggle">
              <input
                type="checkbox"
                checked={props.view.showBorders}
                onChange={() =>
                  props.onView({ ...props.view, showBorders: !props.view.showBorders })
                }
              />
              Fronteiras
            </label>
            <label className="menu-toggle">
              <input
                type="checkbox"
                checked={props.showLabels}
                onChange={props.onToggleLabels}
              />
              Nomes
            </label>
            <label
              className="menu-toggle"
              title="Nomes e contornos discretos de continentes e regiões, conforme o zoom (fora da visão Regiões)"
            >
              <input
                type="checkbox"
                checked={props.view.regionHints !== false}
                onChange={() =>
                  props.onView({ ...props.view, regionHints: props.view.regionHints === false })
                }
              />
              Mostrar regiões
            </label>
            <div
              className={'menu-sub' + (poiMenu ? ' open' : '')}
              onMouseEnter={() => setPoiMenu(true)}
              onMouseLeave={() => setPoiMenu(false)}
            >
              <div className="menu-sub-row">
                <label className="menu-toggle">
                  <input type="checkbox" checked={props.showPois} onChange={props.onTogglePois} />
                  Pontos
                  {props.showPois && props.visiblePoiTypes.size < POI_TYPE_LIST.length && (
                    <span className="menu-note">
                      {props.visiblePoiTypes.size} de {POI_TYPE_LIST.length}
                    </span>
                  )}
                </label>
                <button
                  type="button"
                  className="menu-sub-arrow"
                  aria-haspopup="menu"
                  aria-expanded={poiMenu}
                  title="Quais tipos de ponto mostrar"
                  onClick={() => setPoiMenu((v) => !v)}
                >
                  <span aria-hidden="true">›</span>
                </button>
              </div>
              {poiMenu && (
                <div className="menu menu--sub" role="menu" aria-label="Tipos de ponto no mapa">
                  <div className="menu-label">Mostrar no mapa</div>
                  {POI_TYPE_LIST.map((type) => (
                    <label key={type} className="menu-toggle">
                      <input
                        type="checkbox"
                        checked={props.visiblePoiTypes.has(type)}
                        onChange={() => {
                          props.onTogglePoiType(type)
                          if (!props.showPois) props.onTogglePois()
                        }}
                      />
                      <span className="menu-poi-mark">
                        <PoiMark type={type} />
                      </span>
                      {POI_TYPES[type].label}
                    </label>
                  ))}
                  <hr />
                  <div className="menu-sub-actions">
                    <button
                      type="button"
                      onClick={() => {
                        props.onSetPoiTypes(POI_TYPE_LIST)
                        if (!props.showPois) props.onTogglePois()
                      }}
                    >
                      <span>Todos</span>
                    </button>
                    <button type="button" onClick={() => props.onSetPoiTypes([])}>
                      <span>Nenhum</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
            <label
              className="menu-toggle"
              title="Linhas de latitude e faixas polares: onde o globo espreme o desenho"
            >
              <input type="checkbox" checked={props.showGuides} onChange={props.onToggleGuides} />
              Guias de latitude
            </label>
            <label
              className="menu-toggle"
              title={
                props.canShadeRelief
                  ? 'A sombra das serras e vales por cima do mapa'
                  : 'Gere a altitude no modo Relevo primeiro'
              }
            >
              <input
                type="checkbox"
                disabled={!props.canShadeRelief}
                checked={!!props.view.reliefShade && props.canShadeRelief}
                onChange={() => props.onView({ ...props.view, reliefShade: !props.view.reliefShade })}
              />
              Sombrear relevo
            </label>
          </div>
        )}

        <input
          ref={fileRef}
          type="file"
          accept="application/json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) props.onImport(file)
            e.target.value = ''
            setMenuOpen(false)
          }}
        />
      </div>
    </header>
  )
}

/**
 * O estado do salvamento, sempre a vista: alteracoes pendentes com o botao
 * Salvar em destaque, ou a confirmacao discreta de que esta tudo gravado.
 * O rascunho do navegador protege o trabalho, mas so o Salvar grava no
 * servidor (e e o que o atlas, o globo dos vizinhos e outros aparelhos veem).
 */
function SaveState({ dirty, busy, onSave }: { dirty: boolean; busy: boolean; onSave: () => void }) {
  if (!dirty && !busy) {
    return (
      <span className="save-state save-state--clean" title="Tudo gravado no servidor">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M5 12.5l4.2 4.2L19 7"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        Salvo
      </span>
    )
  }
  return (
    <div className="save-state">
      {dirty && !busy && (
        <span
          className="save-pending"
          title="O rascunho está guardado neste navegador, mas ainda não no servidor"
        >
          <span className="save-pending-dot" aria-hidden="true" />
          Alterações não salvas
        </span>
      )}
      <button
        className="save-button"
        disabled={busy}
        onClick={onSave}
        title="Gravar no servidor (Ctrl+S)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round">
            <path d="M5 4h11.5L20 7.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" />
            <path d="M8 4v5h7V4M7.5 20v-6h9v6" />
          </g>
        </svg>
        {busy ? 'Salvando...' : 'Salvar'}
      </button>
    </div>
  )
}

