import { useEffect, useRef, useState } from 'react'
import {
  PATTERN_IDS,
  PATTERN_LABELS,
  formatKm2,
  HYDRO_INFO,
  HYDRO_TYPES,
  TERRITORY_PHASE,
  type HydroGroup,
  type HydroType,
  type Phase,
  type TextureSpec,
} from '@valenzia/shared'
import type {
  BiomeArea,
  BiomeType,
  Material,
  PaintLayer,
  Poi,
  PoiType,
  Selection,
  Territory,
  TerritoryKind,
  World,
} from '../types'
import type { SlotStats } from './MapView'
import type { FrameTarget } from '../lib/framing'
import { ColorInput, RangeInput } from './DeferredInput'
import type { PhaseTotals, SliverReport, SpeckReport } from '../lib/layers'
import { BIOMES, BIOME_TYPES } from '../lib/biomes'
import { BIOME_GROUPS } from '@valenzia/shared'

/** Os tipos de bioma de cada grupo, na ordem da lista. */
const BIOMES_BY_GROUP = BIOME_GROUPS.map((g) => ({
  ...g,
  types: BIOME_TYPES.filter((t) => BIOMES[t].group === g.id),
})).filter((g) => g.types.length > 0)
import { POI_TYPES, POI_TYPE_LIST } from '../lib/poiTypes'
import { inventName, renameForType, type HydroGuess } from '../lib/hydro'

const HYDRO_GROUPS: { group: HydroGroup; label: string }[] = [
  { group: 'salgadas', label: 'Oceânicas e costeiras' },
  { group: 'paradas', label: 'Continentais paradas' },
  { group: 'correntes', label: 'Continentais correntes' },
]

type Tab = 'paises' | 'mares' | 'zonas' | 'biomas' | 'pontos' | 'terreno'

const TAB_LABEL: Record<Tab, string> = {
  paises: 'Paises',
  mares: 'Águas',
  zonas: 'Zonas',
  biomas: 'Biomas',
  pontos: 'Pontos',
  terreno: 'Terreno',
}

export const PHASE_LABEL: Record<Phase, string> = {
  solid: 'Solido',
  liquid: 'Liquido',
  gas: 'Gasoso',
}

const KIND_LABEL: Record<TerritoryKind, { one: string; many: string; new: string }> = {
  country: { one: 'Pais', many: 'Paises', new: 'Novo pais' },
  sea: { one: "Corpo d'água", many: 'Águas', new: 'Nova água' },
  zone: { one: 'Zona', many: 'Zonas', new: 'Nova zona' },
}

const KIND_HINT: Record<TerritoryKind, string> = {
  country:
    'Crie um pais e use o balde para preencher uma massa de terra inteira num clique, ou o laco e o pincel para recortar na mao.',
  sea: 'Crie uma água (oceano, mar, golfo, lago, rio...) e marque a água. A tinta não sobe na terra.',
  zone: 'Zonas sao regioes da atmosfera de um planeta gasoso: faixas, tempestades, reinos flutuantes. A tinta so pega no gas.',
}

interface SidebarProps {
  /**
   * Visualizando, o painel so mostra: listas, areas e fichas em texto. Os
   * campos, criar, excluir e armar a tinta aparecem editando.
   */
  editing: boolean
  world: World
  selection: Selection
  activePaint: { layer: PaintLayer; slot: number }
  territoryStats: Map<number, SlotStats>
  biomeStats: Map<number, SlotStats>
  /** Pixels e km2 de cada material do terreno. */
  materialStats: Map<number, { area: number; km2: number }>
  /** Id do ponto -> slot do territorio onde ele caiu (0 = nenhum). */
  poiOwners: Map<string, number>
  /** Bioma -> pais -> km2 em comum, lido da pintura (ver slotOverlap). */
  biomeOverlap: () => Map<number, Map<number, number>>
  /** Quem encosta em quem na camada de territorio: pais com pais, agua com pais. */
  territoryNeighbors: Map<number, Set<number>>
  phaseTotals: PhaseTotals
  onSelect: (selection: Selection) => void
  onPaintWith: (layer: PaintLayer, slot: number) => void
  onFocus: (x: number, y: number, scale?: number) => void
  /** Centraliza o pais (ou bioma) e ajusta o zoom ao tamanho dele. */
  onFrame: (target: FrameTarget, which: { kind: 'territory' | 'biome'; slot: number }) => void
  onCreateTerritory: (kind: TerritoryKind) => void
  onCreateBiome: (type: BiomeType) => void
  /** O clima do lugar numa frase (com altitude gerada), ou null. */
  placeClimate?: ((x: number, y: number) => string | null) | null
  onUpdateTerritory: (slot: number, patch: Partial<Territory>) => void
  /** Hidrografia automatica (experimental): ligada ou nao. */
  hydroAuto: boolean
  onHydroAuto: (on: boolean) => void
  /** Roda a deteccao agora, sem esperar o Salvar. */
  onDetectHydro: () => void
  /** O tipo que a deteccao acha de cada mar pintado. */
  hydroGuess: Map<number, HydroGuess>
  onUpdateBiome: (slot: number, patch: Partial<BiomeArea>) => void
  onDeleteTerritory: (slot: number) => void
  onDeleteBiome: (slot: number) => void
  onUpdatePoi: (id: string, patch: Partial<Poi>) => void
  onDeletePoi: (id: string) => void
  onIsolate: (slot: number) => void
  onCreateMaterial: (phase: Phase) => void
  onUpdateMaterial: (code: number, patch: Partial<Material>) => void
  onDeleteMaterial: (code: number, replacement: number) => void
  /** Manchas do terreno com ate `maxSize` pixels: contar e limpar. */
  /** Conta fora da tela; null = ja ha um pedido mais novo. */
  onCountSpecks: (maxSize: number) => Promise<SpeckReport | null>
  onCleanSpecks: (maxSize: number) => SpeckReport
  /** Chao sem dono colado num territorio: contar e preencher com o vizinho. */
  onCountSlivers: () => Promise<SliverReport | null>
  onFillSlivers: () => SliverReport
  placingPoi: PoiType | null
  onPlacingPoi: (type: PoiType | null) => void
  visiblePoiTypes: Set<PoiType>
  onTogglePoiType: (type: PoiType) => void
}

function percent(part: number, whole: number) {
  if (!whole) return '0%'
  const p = (100 * part) / whole
  return p < 0.1 ? '<0,1%' : p.toFixed(1).replace('.', ',') + '%'
}

/**
 * O painel tem dois niveis: a lista, ou a ficha do item escolhido. Nunca os
 * dois ao mesmo tempo -- com a ficha aberta, a lista inteira so competiria por
 * atencao e espaco.
 */
export function Sidebar(props: SidebarProps) {
  const { world, selection } = props

  const selected = (() => {
    if (!selection) return null
    if (selection.kind === 'territory') {
      return world.territories.find((t) => t.slot === selection.slot) ?? null
    }
    if (selection.kind === 'biome') {
      return world.biomes.find((b) => b.slot === selection.slot) ?? null
    }
    return world.pois.find((p) => p.id === selection.id) ?? null
  })()

  // A aba mora aqui, e nao na lista: a lista some enquanto a ficha esta
  // aberta, e voltar nao pode cair sempre em Paises.
  const [tab, setTab] = useState<Tab | null>(null)
  /**
   * De uma ficha para outra (o bioma do pais, o pais do bioma): voltar leva
   * a ficha de onde se veio, e nao a lista. Um nivel so.
   */
  const [trail, setTrail] = useState<{ from: Target; to: Target } | null>(null)
  /** O filtro de pais da lista de biomas: sobrevive a ida e volta da ficha. */
  const [biomeCountry, setBiomeCountry] = useState<BiomeCountryFilter>('todos')
  const selectedTab = selected ? tabOf(selected) : null
  useEffect(() => {
    // Voltar da ficha leva a aba dela (a que o botao de voltar anuncia).
    if (selectedTab) setTab(selectedTab)
  }, [selectedTab])
  useEffect(() => {
    // Escolheu outra coisa (no mapa, na lista): a volta de antes nao vale mais.
    setTrail((t) => (t && (!selection || !sameTarget(t.to, selection)) ? null : t))
  }, [selection])

  if (selected) {
    const fromHere = trail && selection && sameTarget(trail.to, selection) ? trail.from : null
    const origin = fromHere ? nameOf(world, fromHere) : null
    const nav: Nav = {
      go: (target) => {
        if (selection) setTrail({ from: selection, to: target })
        props.onSelect(target)
        if (target.kind === 'poi') {
          const poi = world.pois.find((p) => p.id === target.id)
          if (poi) props.onFocus(poi.x, poi.y)
          return
        }
        const stats = (target.kind === 'territory' ? props.territoryStats : props.biomeStats).get(target.slot)
        if (props.editing) props.onPaintWith(target.kind, target.slot)
        if (stats) props.onFrame(stats, target)
      },
      backTo: origin,
      back: () => {
        if (fromHere && origin) nav.go(fromHere)
        else props.onSelect(null)
        setTrail(null)
      },
    }
    return <DetailPanel {...props} selected={selected} nav={nav} />
  }
  return (
    <ListPanel
      {...props}
      tab={tab}
      onTab={setTab}
      biomeCountry={biomeCountry}
      onBiomeCountry={setBiomeCountry}
    />
  )
}

/** Todos, so os de um pais (slot), ou so os fora de qualquer pais. */
type BiomeCountryFilter = 'todos' | 'nenhum' | number

type Target = NonNullable<Selection>

/** Andar entre fichas, com a volta para a de onde se veio. */
interface Nav {
  go: (target: Target) => void
  /** O nome da ficha de onde se veio, se for o caso. */
  backTo: string | null
  back: () => void
}

function sameTarget(a: Target, b: Target): boolean {
  if (a.kind === 'poi') return b.kind === 'poi' && a.id === b.id
  return b.kind !== 'poi' && a.kind === b.kind && a.slot === b.slot
}

function nameOf(world: World, target: Target): string | null {
  if (target.kind === 'territory') return world.territories.find((t) => t.slot === target.slot)?.name ?? null
  if (target.kind === 'biome') return world.biomes.find((b) => b.slot === target.slot)?.name ?? null
  return world.pois.find((p) => p.id === target.id)?.name ?? null
}

/** A aba onde a entidade aparece na lista. */
function tabOf(entity: Territory | BiomeArea | Poi): Tab {
  if ('kind' in entity)
    return entity.kind === 'sea' ? 'mares' : entity.kind === 'zone' ? 'zonas' : 'paises'
  if ('type' in entity && entity.type in BIOMES) return 'biomas'
  return 'pontos'
}

/* --------------------------------------------------------------- a lista */

/** As abas que fazem sentido neste corpo: sem gas, nao ha zona; sem mar, nao ha mares. */
function tabsFor(world: World): Tab[] {
  const has = (phase: Phase) => world.materials.some((m) => m.phase === phase)
  const kinds = new Set(world.territories.map((t) => t.kind))
  const tabs: Tab[] = []
  if (has('solid') || kinds.has('country')) tabs.push('paises')
  if (has('liquid') || kinds.has('sea')) tabs.push('mares')
  if (has('gas') || kinds.has('zone')) tabs.push('zonas')
  if (has('solid') || world.biomes.length) tabs.push('biomas')
  tabs.push('pontos', 'terreno')
  return tabs
}

/** Sem acento e sem caixa: "ozeria" acha "Ozéria". */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()
}

type SortOrder = 'area' | 'nome' | 'recente'
const SORT_LABEL: Record<SortOrder, string> = { area: 'Maior', nome: 'A–Z', recente: 'Recente' }
const SORT_KEY = 'valenzia:ordem-lista'
/** Lista curta nao precisa de busca. */
const SEARCH_FROM = 8

function readSort(): SortOrder {
  const saved = localStorage.getItem(SORT_KEY)
  return saved === 'nome' || saved === 'recente' ? saved : 'area'
}

/** Campo de busca da lista, com a contagem do que sobrou. */
function ListSearch(props: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  shown: number
  total: number
}) {
  return (
    <div className="list-search">
      <input
        type="search"
        value={props.value}
        placeholder={props.placeholder}
        aria-label={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') props.onChange('')
        }}
      />
      {props.value && (
        <span className="muted small">
          {props.shown} de {props.total}
        </span>
      )}
    </div>
  )
}

type ListProps = SidebarProps & {
  biomeCountry: BiomeCountryFilter
  onBiomeCountry: (filter: BiomeCountryFilter) => void
}

function ListPanel(props: ListProps & { tab: Tab | null; onTab: (tab: Tab) => void }) {
  const { world, activePaint } = props
  const tabs = tabsFor(world)
  const setTab = props.onTab
  const tab = props.tab && tabs.includes(props.tab) ? props.tab : tabs[0]
  const [query, setQuery] = useState('')
  const [sort, setSortState] = useState<SortOrder>(readSort)
  const setSort = (order: SortOrder) => {
    setSortState(order)
    localStorage.setItem(SORT_KEY, order)
  }
  const needle = fold(query)

  // Pontos: a busca acha pelo nome do ponto ou do pais em que ele esta.
  const shownPois = world.pois
    .map((poi) => ({
      poi,
      owner: world.territories.find((t) => t.slot === props.poiOwners.get(poi.id)),
    }))
    .filter(
      ({ poi, owner }) =>
        !needle || fold(poi.name).includes(needle) || (owner && fold(owner.name).includes(needle)),
    )

  const territoryList = (kind: TerritoryKind) => {
    const all = world.territories.filter((t) => t.kind === kind)
    const list = all.filter((t) => !needle || fold(t.name).includes(needle))
    const areaOf = (t: Territory) => props.territoryStats.get(t.slot)?.km2 ?? 0
    if (sort === 'area') list.sort((a, b) => areaOf(b) - areaOf(a))
    else if (sort === 'nome') list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    else list.reverse()
    const whole = props.phaseTotals.km2[TERRITORY_PHASE[kind]]
    return (
      <>
        {props.editing && (
          <button className="primary" onClick={() => props.onCreateTerritory(kind)}>
            + {KIND_LABEL[kind].new}
          </button>
        )}
        {all.length === 0 && (
          <p className="muted small hint">{props.editing ? KIND_HINT[kind] : 'Nenhum ainda.'}</p>
        )}
        {props.editing && kind === 'country' && <SliverFiller {...props} />}
        {props.editing && kind === 'sea' && (
          <div className="hydro-toggle-row">
            <label
              className="hydro-toggle"
              title="Ao salvar: agua isolada vira lago, canal fino vira rio, e cada mar ganha um tipo (golfo, baia...) e um nome pela forma"
            >
              <input
                type="checkbox"
                checked={props.hydroAuto}
                onChange={(e) => props.onHydroAuto(e.target.checked)}
              />
              Detectar hidrografia ao salvar <span className="muted">(experimental)</span>
            </label>
            {props.hydroAuto && (
              <button
                className="chip"
                title="Roda a deteccao agora, sem salvar"
                onClick={props.onDetectHydro}
              >
                detectar agora
              </button>
            )}
          </div>
        )}
        {all.length >= SEARCH_FROM && (
          <>
            <ListSearch
              value={query}
              onChange={setQuery}
              placeholder={'Buscar ' + KIND_LABEL[kind].many.toLowerCase()}
              shown={list.length}
              total={all.length}
            />
            <div className="segmented list-sort" role="group" aria-label="Ordem da lista">
              {(Object.keys(SORT_LABEL) as SortOrder[]).map((order) => (
                <button
                  key={order}
                  className={sort === order ? 'active' : ''}
                  aria-pressed={sort === order}
                  onClick={() => setSort(order)}
                >
                  {SORT_LABEL[order]}
                </button>
              ))}
            </div>
          </>
        )}
        {needle && list.length === 0 && (
          <p className="muted small hint">Nada com "{query.trim()}".</p>
        )}
        <ul className="list">
          {list.map((entity) => {
            const stats = props.territoryStats.get(entity.slot)
            const isPainting =
              props.editing && activePaint.layer === 'territory' && activePaint.slot === entity.slot
            return (
              <li key={entity.slot}>
                <button
                  className="row"
                  title={stats ? formatKm2(stats.km2) : 'Ainda sem pintura'}
                  onClick={() => {
                    props.onSelect({ kind: 'territory', slot: entity.slot })
                    if (props.editing) props.onPaintWith('territory', entity.slot)
                    if (stats) props.onFrame(stats, { kind: 'territory', slot: entity.slot })
                  }}
                >
                  <span className="dot" style={{ background: entity.color }} />
                  <span className="row-name">{entity.name}</span>
                  {isPainting && <span className="badge badge--paint">ativo</span>}
                  {entity.kind === 'sea' && entity.hydro && (
                    <span className="badge">{HYDRO_INFO[entity.hydro].label}</span>
                  )}
                  <span className="muted small">
                    {stats ? percent(stats.km2, whole) : '--'}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </>
    )
  }

  return (
    <aside className="panel">
      <nav className="tabs">
        {tabs.map((t) => (
          <button
            key={t}
            className={tab === t ? 'active' : ''}
            onClick={() => {
              setTab(t)
              setQuery('')
            }}
          >
            {TAB_LABEL[t]}
          </button>
        ))}
      </nav>

      <div className="panel-body">
        {tab === 'paises' && territoryList('country')}
        {tab === 'mares' && territoryList('sea')}
        {tab === 'zonas' && territoryList('zone')}

        {tab === 'biomas' && (
          <>
            {props.editing && (
              <details className="biome-new" open={world.biomes.length === 0 || undefined}>
                <summary>+ Novo bioma</summary>
                <p className="muted small hint">
                  Escolha um tipo para criar uma area nova, depois marque a area com
                  o laco, o pincel ou o balde. Bioma so pega em terreno solido.
                </p>
                {BIOMES_BY_GROUP.map((group) => (
                  <div key={group.id} className="biome-group">
                    <h4 className="biome-group-title">{group.label}</h4>
                    <div className="chips">
                      {group.types.map((type) => (
                        <button
                          key={type}
                          className="chip"
                          title={BIOMES[type].hint}
                          onClick={() => props.onCreateBiome(type)}
                        >
                          <span className="dot" style={{ background: BIOMES[type].color }} />
                          {BIOMES[type].label}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </details>
            )}
            {!props.editing && world.biomes.length === 0 && (
              <p className="muted small hint">Nenhum ainda.</p>
            )}
            <BiomeList {...props} />
          </>
        )}

        {tab === 'terreno' && <TerrainTab {...props} />}

        {tab === 'pontos' && (
          <>
            {props.editing && (
              <>
                <p className="muted small hint">
                  Clique num tipo e depois no mapa. Esc sai do modo.
                </p>
                <div className="chips">
                  {POI_TYPE_LIST.map((type) => (
                    <button
                      key={type}
                      className={'chip' + (props.placingPoi === type ? ' active' : '')}
                      onClick={() => props.onPlacingPoi(props.placingPoi === type ? null : type)}
                    >
                      <span className="dot" style={{ background: POI_TYPES[type].color }} />
                      {POI_TYPES[type].label}
                    </button>
                  ))}
                </div>
              </>
            )}

            <h3 className="section-title">Mostrar no mapa</h3>
            <div className="chips">
              {POI_TYPE_LIST.map((type) => (
                <button
                  key={type}
                  className={'chip filter' + (props.visiblePoiTypes.has(type) ? ' active' : '')}
                  onClick={() => props.onTogglePoiType(type)}
                >
                  {POI_TYPES[type].label}
                </button>
              ))}
            </div>

            {world.pois.length >= SEARCH_FROM && (
              <ListSearch
                value={query}
                onChange={setQuery}
                placeholder="Buscar pontos ou pais"
                shown={shownPois.length}
                total={world.pois.length}
              />
            )}
            {needle && shownPois.length === 0 && (
              <p className="muted small hint">Nada com "{query.trim()}".</p>
            )}
            <ul className="list">
              {shownPois.map(({ poi, owner }) => {
                return (
                  <li key={poi.id}>
                    <button
                      className="row"
                      onClick={() => {
                        props.onSelect({ kind: 'poi', id: poi.id })
                        props.onFocus(poi.x, poi.y)
                      }}
                    >
                      <span className="dot" style={{ background: POI_TYPES[poi.type].color }} />
                      <span className="row-name">{poi.name}</span>
                      <span className="muted small">
                        {owner ? owner.name : POI_TYPES[poi.type].label}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </div>
    </aside>
  )
}

/* ------------------------------------------------------------- terreno */

/**
 * Os materiais do chao. Escolher um ja arma a ferramenta com ele; o que
 * estiver armado abre o editor de cor, fase e textura logo abaixo.
 */
function TerrainTab(props: SidebarProps) {
  const { world, activePaint } = props
  const armed = props.editing && activePaint.layer === 'terrain' ? activePaint.slot : -1
  const total =
    props.phaseTotals.km2.solid + props.phaseTotals.km2.liquid + props.phaseTotals.km2.gas

  return (
    <>
      <p className="muted small hint">
        {props.editing
          ? 'O chao do mapa. Escolha um material e desenhe com o pincel, o laco ou o ' +
            'balde: e assim que se cria um continente do zero ou se abre um canal. ' +
            'Pais pega so no solido, mar no liquido e zona no gas -- a tinta que ' +
            'ficar do lado errado sai junto, no mesmo desfazer.'
          : 'Os materiais do chao e quanto do corpo cada um cobre.'}
      </p>

      <ul className="list">
        {world.materials.map((m) => {
          const stats = props.materialStats.get(m.code)
          const isArmed = armed === m.code
          return (
            <li key={m.code}>
              <button
                className={'row' + (isArmed ? ' row--open' : '') + (props.editing ? '' : ' row--static')}
                onClick={() => props.editing && props.onPaintWith('terrain', m.code)}
              >
                <span className="dot" style={{ background: m.color }} />
                <span className="row-name">{m.name}</span>
                {isArmed && <span className="badge badge--paint">ativo</span>}
                <span className="muted small">
                  {PHASE_LABEL[m.phase]} · {stats ? percent(stats.km2, total) : '0%'}
                </span>
              </button>
              {isArmed && <MaterialEditor {...props} material={m} />}
            </li>
          )
        })}
      </ul>

      {props.editing && (
        <>
          <h3 className="section-title">Novo material</h3>
          <div className="chips">
            {(['solid', 'liquid', 'gas'] as Phase[]).map((phase) => (
              <button key={phase} className="chip" onClick={() => props.onCreateMaterial(phase)}>
                + {PHASE_LABEL[phase]}
              </button>
            ))}
          </div>

          <SpeckCleaner {...props} />
        </>
      )}
    </>
  )
}

/**
 * Fiapos de terra sem dono colados num pais: a franja que o laco nao pegou.
 * So aparece quando ha algum; um clique entrega cada pixel ao pais mais perto.
 */
/** Recontagem depois que a pintura assenta: espera a mao parar de vez. */
const RECOUNT_DELAY = 1200

function SliverFiller(props: SidebarProps) {
  const [report, setReport] = useState<SliverReport | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const { onCountSlivers, territoryStats } = props

  // Reconta quando a pintura assenta (as estatisticas sao refeitas) -- com
  // folga, para nao varrer o mapa entre uma pincelada e a proxima.
  useEffect(() => {
    let alive = true
    const id = window.setTimeout(() => {
      void onCountSlivers().then((r) => alive && r && setReport(r))
    }, RECOUNT_DELAY)
    return () => {
      alive = false
      window.clearTimeout(id)
    }
  }, [onCountSlivers, territoryStats])

  if (done) return <p className="muted small hint">{done}</p>
  if (!report || report.count === 0) return null
  return (
    <div className="sliver-note">
      <p className="muted small">
        {report.count.toLocaleString('pt-BR')}{' '}
        {report.count === 1 ? 'fiapo de terra sem dono' : 'fiapos de terra sem dono'} colados em
        paises ({report.pixels.toLocaleString('pt-BR')} px).
      </p>
      <button
        className="button"
        title="Cada pixel vai para o pais mais perto. Da para desfazer."
        onClick={() => {
          const r = props.onFillSlivers()
          setDone(
            r.count.toLocaleString('pt-BR') +
              (r.count === 1 ? ' fiapo preenchido.' : ' fiapos preenchidos.') +
              ' Ctrl+Z desfaz.',
          )
          window.setTimeout(() => setDone(null), 6000)
        }}
      >
        Preencher
      </button>
    </div>
  )
}

/** Tamanhos oferecidos para a limpeza, em pixels. */
const SPECK_SIZES = [16, 32, 64, 128, 256, 512, 1024]

/**
 * Limpeza de manchas: ilhotas e lagoinhas que sobraram da imagem de origem e
 * viram pontinhos no mapa. Mostra quantas cabem no limite antes de apagar.
 */
function SpeckCleaner(props: SidebarProps) {
  const [index, setIndex] = useState(3)
  const [report, setReport] = useState<SpeckReport | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const maxSize = SPECK_SIZES[index]
  const { onCountSpecks, materialStats } = props

  // Recontar depois que o slider para (logo), e quando o terreno muda (com
  // folga, para nao varrer o mapa entre uma pincelada e a proxima).
  const lastSize = useRef<number | null>(null)
  useEffect(() => {
    // Abrir a aba (ainda sem tamanho anterior) tambem conta logo.
    const slider = lastSize.current !== maxSize
    lastSize.current = maxSize
    let alive = true
    const id = window.setTimeout(
      () => void onCountSpecks(maxSize).then((r) => alive && r && setReport(r)),
      slider ? 150 : RECOUNT_DELAY,
    )
    return () => {
      alive = false
      window.clearTimeout(id)
    }
  }, [maxSize, onCountSpecks, materialStats])

  return (
    <>
      <h3 className="section-title">Limpar manchas</h3>
      <p className="muted small hint">
        Ilhotas, lagoinhas e pingos de material menores que o limite viram o
        material em volta. Da para desfazer.
      </p>
      <label className="form-field">
        <span>Ate {maxSize} px</span>
        <input
          type="range"
          min={0}
          max={SPECK_SIZES.length - 1}
          step={1}
          value={index}
          onChange={(e) => {
            setIndex(Number(e.target.value))
            setDone(null)
          }}
        />
      </label>
      <p className="muted small">
        {report === null
          ? 'Contando...'
          : report.count === 0
            ? 'Nenhuma mancha desse tamanho.'
            : report.count + (report.count === 1 ? ' mancha' : ' manchas') +
              ' · ' + report.pixels.toLocaleString('pt-BR') + ' px'}
      </p>
      <button
        className="button"
        disabled={!report || report.count === 0}
        onClick={() => {
          const r = props.onCleanSpecks(maxSize)
          setDone(r.count + (r.count === 1 ? ' mancha limpa.' : ' manchas limpas.'))
          void onCountSpecks(maxSize).then((next) => next && setReport(next))
        }}
      >
        Limpar
      </button>
      {done && <p className="muted small">{done}</p>}
    </>
  )
}

function MaterialEditor(props: SidebarProps & { material: Material }) {
  const { material: m, world } = props
  const others = world.materials.filter((x) => x.code !== m.code)
  const [replacement, setReplacement] = useState<number>(others[0]?.code ?? -1)
  const texture: TextureSpec = m.texture ?? { pattern: 'liso' }
  const setTexture = (patch: Partial<TextureSpec>) =>
    props.onUpdateMaterial(m.code, { texture: { ...texture, ...patch } })

  return (
    <div className="material-editor">
      <div className="field">
        <label>Nome</label>
        <input
          value={m.name}
          onChange={(e) => props.onUpdateMaterial(m.code, { name: e.target.value })}
        />
      </div>
      <div className="field-row">
        <div className="field">
          <label>Cor</label>
          <ColorInput
            value={m.color}
            onChange={(color) => props.onUpdateMaterial(m.code, { color })}
          />
        </div>
        <div className="field">
          <label>Fase</label>
          <select
            value={m.phase}
            onChange={(e) => props.onUpdateMaterial(m.code, { phase: e.target.value as Phase })}
          >
            {(['solid', 'liquid', 'gas'] as Phase[]).map((p) => (
              <option key={p} value={p}>
                {PHASE_LABEL[p]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="field-row">
        <div className="field">
          <label>Textura</label>
          <select
            value={texture.pattern}
            onChange={(e) => setTexture({ pattern: e.target.value as TextureSpec['pattern'] })}
          >
            {PATTERN_IDS.map((p) => (
              <option key={p} value={p}>
                {PATTERN_LABELS[p]}
              </option>
            ))}
          </select>
        </div>
        {texture.pattern !== 'liso' && (
          <div className="field">
            <label title="Sem segunda cor, o padrao so clareia e escurece">2a cor</label>
            <div className="inline-controls">
              <ColorInput
                value={texture.color2 ?? m.color}
                onChange={(color2) => setTexture({ color2 })}
              />
              {texture.color2 && (
                <button
                  className="chip"
                  title="Tirar a segunda cor"
                  onClick={() => setTexture({ color2: undefined })}
                >
                  x
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {texture.pattern !== 'liso' && (
        <div className="field-row">
          <div className="field">
            <label>Intensidade</label>
            <RangeInput
              min={0}
              max={1}
              step={0.05}
              value={texture.intensity ?? 0.5}
              onChange={(intensity) => setTexture({ intensity })}
            />
          </div>
          <div className="field">
            <label>Escala</label>
            <RangeInput
              min={4}
              max={512}
              step={4}
              value={texture.scale ?? 64}
              onChange={(scale) => setTexture({ scale })}
            />
          </div>
        </div>
      )}

      {others.length > 0 && (
        <div className="field">
          <label>Excluir, trocando os pixels por</label>
          <div className="inline-controls">
            <select value={replacement} onChange={(e) => setReplacement(Number(e.target.value))}>
              {others.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.name}
                </option>
              ))}
            </select>
            <button
              className="danger"
              onClick={() => {
                if (confirm('Excluir o material ' + m.name + '?')) {
                  props.onDeleteMaterial(m.code, replacement)
                }
              }}
            >
              Excluir
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * A lista de biomas, com busca (pelo nome, pelo tipo ou pelo pais) e filtro
 * por pais -- com centenas de areas sugeridas, e assim que se acha uma.
 * O pais de cada area e o que tem mais dela, lido da pintura.
 */
function BiomeList(props: ListProps) {
  const { world, activePaint } = props
  const [query, setQuery] = useState('')
  const [sort, setSortState] = useState<SortOrder>(readSort)
  const setSort = (order: SortOrder) => {
    setSortState(order)
    localStorage.setItem(SORT_KEY, order)
  }
  const needle = fold(query)
  const overlap = props.biomeOverlap()
  const countries = new Map(world.territories.filter((t) => t.kind === 'country').map((t) => [t.slot, t]))
  /** O pais com mais da area, e quanto dela cai no pais filtrado. */
  const mainCountry = (b: BiomeArea): Territory | null => {
    let best: Territory | null = null
    let most = 0
    for (const [slot, km2] of overlap.get(b.slot) ?? []) {
      const t = countries.get(slot)
      if (t && km2 > most) {
        best = t
        most = km2
      }
    }
    return best
  }
  const filter = props.biomeCountry
  const inFilter = (b: BiomeArea): number => {
    const total = props.biomeStats.get(b.slot)?.km2 ?? 0
    if (filter === 'todos') return total
    const inner = overlap.get(b.slot)
    if (filter === 'nenhum') {
      let owned = 0
      for (const [slot, km2] of inner ?? []) if (countries.has(slot)) owned += km2
      return total - owned > 0.001 * total ? total - owned : 0
    }
    return inner?.get(filter) ?? 0
  }

  // Os paises que tem bioma, para o filtro.
  const withBiomes = new Map<number, number>()
  for (const inner of overlap.values()) {
    for (const [slot, km2] of inner) {
      if (countries.has(slot)) withBiomes.set(slot, (withBiomes.get(slot) ?? 0) + km2)
    }
  }
  const filterCountries = [...withBiomes.keys()]
    .map((slot) => countries.get(slot)!)
    .sort((a, c) => a.name.localeCompare(c.name, 'pt-BR'))
  const filterGone = typeof filter === 'number' && !countries.has(filter)
  const active: BiomeCountryFilter = filterGone ? 'todos' : filter

  const rows = world.biomes
    .map((b) => ({ b, km2: active === filter ? inFilter(b) : props.biomeStats.get(b.slot)?.km2 ?? 0, owner: mainCountry(b) }))
    .filter(({ km2 }) => active === 'todos' || km2 > 0)
  const shown = rows.filter(
    ({ b, owner }) =>
      !needle ||
      fold(b.name).includes(needle) ||
      fold(BIOMES[b.type].label).includes(needle) ||
      (owner !== null && fold(owner.name).includes(needle)),
  )
  if (sort === 'area') shown.sort((a, c) => c.km2 - a.km2)
  else if (sort === 'nome') shown.sort((a, c) => a.b.name.localeCompare(c.b.name, 'pt-BR'))
  else shown.reverse()
  const whole =
    typeof active === 'number'
      ? (props.territoryStats.get(active)?.km2 ?? 0)
      : props.phaseTotals.km2.solid

  if (world.biomes.length === 0) return null
  return (
    <>
      {filterCountries.length > 0 && (
        <label className="biome-filter">
          <span className="muted small">País</span>
          <select
            value={String(active)}
            onChange={(e) => {
              const v = e.target.value
              props.onBiomeCountry(v === 'todos' || v === 'nenhum' ? v : Number(v))
            }}
          >
            <option value="todos">Todos</option>
            {filterCountries.map((t) => (
              <option key={t.slot} value={t.slot}>
                {t.name}
              </option>
            ))}
            <option value="nenhum">Fora de qualquer país</option>
          </select>
        </label>
      )}
      {rows.length >= SEARCH_FROM && (
        <>
          <ListSearch
            value={query}
            onChange={setQuery}
            placeholder="Buscar bioma, tipo ou país"
            shown={shown.length}
            total={rows.length}
          />
          <div className="segmented list-sort" role="group" aria-label="Ordem da lista">
            {(Object.keys(SORT_LABEL) as SortOrder[]).map((order) => (
              <button
                key={order}
                className={sort === order ? 'active' : ''}
                aria-pressed={sort === order}
                onClick={() => setSort(order)}
              >
                {SORT_LABEL[order]}
              </button>
            ))}
          </div>
        </>
      )}
      {needle && shown.length === 0 && <p className="muted small hint">Nada com "{query.trim()}".</p>}
      {!needle && rows.length === 0 && <p className="muted small hint">Nenhum bioma aqui.</p>}
      <ul className="list">
        {shown.map(({ b: biome, km2, owner }) => {
          const stats = props.biomeStats.get(biome.slot)
          const isPainting =
            props.editing && activePaint.layer === 'biome' && activePaint.slot === biome.slot
          return (
            <li key={biome.slot}>
              <button
                className="row"
                title={
                  BIOMES[biome.type].label +
                  (stats ? ' · ' + formatKm2(stats.km2) : ' · ainda sem pintura') +
                  (owner ? ' · ' + owner.name : '')
                }
                onClick={() => {
                  props.onSelect({ kind: 'biome', slot: biome.slot })
                  if (props.editing) props.onPaintWith('biome', biome.slot)
                  if (stats) props.onFrame(stats, { kind: 'biome', slot: biome.slot })
                }}
              >
                <span className="dot" style={{ background: BIOMES[biome.type].color }} />
                <span className="row-name">{biome.name}</span>
                {isPainting && <span className="badge badge--paint">ativo</span>}
                {biome.auto && !isPainting && (
                  <span className="badge" title="Sugerido pelo relevo e pelo clima">
                    auto
                  </span>
                )}
                <span className="muted small row-side">
                  {active === 'todos' ? (owner?.name ?? '--') : stats ? percent(km2, whole) : '--'}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}

/* ---------------------------------------------------------------- a ficha */

type DetailProps = SidebarProps & { nav: Nav; onBack: () => void }

function DetailPanel(props: SidebarProps & { selected: Territory | BiomeArea | Poi; nav: Nav }) {
  const { selected } = props
  const back = props.nav.back

  if ('kind' in selected) return <TerritoryDetail {...props} t={selected} onBack={back} />
  if ('type' in selected && selected.type in BIOMES) {
    return <BiomeDetail {...props} b={selected as BiomeArea} onBack={back} />
  }
  return <PoiDetail {...props} poi={selected as Poi} onBack={back} />
}

function DetailHead({
  onBack,
  backLabel,
  action,
  children,
}: {
  onBack: () => void
  backLabel: string
  /** Botao opcional na ponta direita, na mesma linha do voltar. */
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <header className="detail-head">
      <div className="detail-top">
        <button className="back" onClick={onBack}>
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
          {backLabel}
        </button>
        {action}
      </div>
      {children}
    </header>
  )
}

/** O "+" da ficha: cria outro do mesmo tipo sem voltar para a lista. */
function NewButton({
  label,
  active,
  onClick,
}: {
  label: string
  active?: boolean
  onClick: () => void
}) {
  return (
    <button
      className={'icon-button' + (active ? ' active' : '')}
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12 5v14M5 12h14"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    </button>
  )
}

function TerritoryDetail(props: DetailProps & { t: Territory }) {
  const { t } = props
  const stats = props.territoryStats.get(t.slot)
  const whole = props.phaseTotals.km2[TERRITORY_PHASE[t.kind]]
  const label = KIND_LABEL[t.kind]

  return (
    <aside className="panel">
      <DetailHead
        onBack={props.onBack}
        backLabel={props.nav.backTo ?? label.many}
        action={
          <div className="detail-actions">
            {props.editing && (
              <NewButton label={label.new} onClick={() => props.onCreateTerritory(t.kind)} />
            )}
            <button
              className="icon-button"
              disabled={!stats}
              aria-label={'Ver ' + t.name + ' isoladamente'}
              title={
                stats ? 'Ver isoladamente, sem vizinhos nem mar' : 'Pinte o territorio primeiro'
              }
              onClick={() => props.onIsolate(t.slot)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M2 12s3.8-6 10-6 10 6 10 6-3.8 6-10 6-10-6-10-6z"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinejoin="round"
                />
                <circle cx="12" cy="12" r="3.1" fill="currentColor" />
              </svg>
            </button>
          </div>
        }
      >
        <Title
          editing={props.editing}
          value={t.name}
          onChange={(name) =>
            props.onUpdateTerritory(t.slot, t.kind === 'sea' ? { name, autoName: false } : { name })
          }
        />
        <div className="swatch-row">
          {props.editing && t.kind === 'sea' ? (
            // Mar nao escolhe cor: e sempre a da agua.
            <>
              <span className="swatch" style={{ background: t.color }} />
              <span className="muted small">cor da água</span>
            </>
          ) : props.editing ? (
            <ColorInput
              value={t.color}
              onChange={(color) => props.onUpdateTerritory(t.slot, { color })}
            />
          ) : (
            <span className="swatch" style={{ background: t.color }} />
          )}
          <span className="muted small">
            {t.kind === 'sea' && t.hydro ? HYDRO_INFO[t.hydro].label : label.one}
          </span>
          {props.editing && (
            <button className="chip" onClick={() => props.onPaintWith('territory', t.slot)}>
              pintar com este
            </button>
          )}
        </div>
        {props.editing && t.kind === 'sea' && <HydroEditor {...props} sea={t} />}
        {stats && (
          <p className="muted small">
            {formatKm2(stats.km2)} · {percent(stats.km2, whole)} do{' '}
            {t.kind === 'country' ? 'solo' : t.kind === 'sea' ? 'água' : 'gas'}
          </p>
        )}
      </DetailHead>

      <div className="panel-body">
        {t.kind === 'country' && (
          <>
            <Field
              editing={props.editing}
              label="Governo"
              value={t.governo}
              onChange={(v) => props.onUpdateTerritory(t.slot, { governo: v })}
            />
            <Field
              editing={props.editing}
              label="Populacao"
              value={t.populacao}
              onChange={(v) => props.onUpdateTerritory(t.slot, { populacao: v })}
            />
          </>
        )}
        <Field
          editing={props.editing}
          label="Descricao"
          value={t.descricao}
          multiline
          onChange={(v) => props.onUpdateTerritory(t.slot, { descricao: v })}
        />

        {t.kind === 'country' && <CountryBiomes {...props} slot={t.slot} />}
        {t.kind !== 'zone' && <TerritoryWaters {...props} t={t} />}
        <TerritoryPois {...props} slot={t.slot} />

        {props.editing && (
          <button
            className="danger"
            onClick={() => {
              if (confirm('Excluir ' + t.name + ' e apagar a pintura dele?')) {
                props.onDeleteTerritory(t.slot)
              }
            }}
          >
            Excluir
          </button>
        )}
      </div>
    </aside>
  )
}

function BiomeDetail(props: DetailProps & { b: BiomeArea }) {
  const { b } = props
  const stats = props.biomeStats.get(b.slot)

  return (
    <aside className="panel">
      <DetailHead
        onBack={props.onBack}
        backLabel={props.nav.backTo ?? 'Biomas'}
        action={
          props.editing && (
            <NewButton
              label={'Novo bioma: ' + BIOMES[b.type].label.toLowerCase()}
              onClick={() => props.onCreateBiome(b.type)}
            />
          )
        }
      >
        <Title
          editing={props.editing}
          value={b.name}
          onChange={(name) => props.onUpdateBiome(b.slot, { name })}
        />
        <div className="swatch-row">
          <span className="swatch" style={{ background: BIOMES[b.type].color }} />
          {props.editing ? (
            <select
              value={b.type}
              onChange={(e) => props.onUpdateBiome(b.slot, { type: e.target.value as BiomeType })}
            >
              {BIOMES_BY_GROUP.map((group) => (
                <optgroup key={group.id} label={group.label}>
                  {group.types.map((t) => (
                    <option key={t} value={t}>
                      {BIOMES[t].label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          ) : (
            <span className="muted small">{BIOMES[b.type].label}</span>
          )}
          {props.editing && (
            <button className="chip" onClick={() => props.onPaintWith('biome', b.slot)}>
              pintar
            </button>
          )}
        </div>
        {stats && (
          <p className="muted small">
            {formatKm2(stats.km2)} · {percent(stats.km2, props.phaseTotals.km2.solid)} do solo
          </p>
        )}
        <p className="muted small">{BIOMES[b.type].hint}</p>
        {b.auto && (
          <p className="small biome-auto-note">
            Automatico: sugerido pelo relevo e pelo clima. Aplicar de novo a sugestao troca
            este bioma; mexer na ficha o torna seu.
          </p>
        )}
      </DetailHead>

      <div className="panel-body">
        <Field
          editing={props.editing}
          label="Descricao"
          value={b.descricao}
          multiline
          onChange={(v) => props.onUpdateBiome(b.slot, { descricao: v })}
        />
        <BiomeCountries {...props} b={b} />
        {props.editing && (
          <button
            className="danger"
            onClick={() => {
              if (confirm('Excluir ' + b.name + ' e apagar a pintura dela?')) {
                props.onDeleteBiome(b.slot)
              }
            }}
          >
            Excluir
          </button>
        )}
      </div>
    </aside>
  )
}

function PoiDetail(props: DetailProps & { poi: Poi }) {
  const { poi } = props
  const ownerSlot = props.poiOwners.get(poi.id) ?? 0
  const owner = props.world.territories.find((t) => t.slot === ownerSlot)

  return (
    <aside className="panel">
      <DetailHead
        onBack={props.onBack}
        backLabel={props.nav.backTo ?? 'Pontos'}
        action={
          props.editing && (
            <NewButton
              label={'Novo ponto: ' + POI_TYPES[poi.type].label.toLowerCase() + ' (clique no mapa)'}
              active={props.placingPoi === poi.type}
              onClick={() => props.onPlacingPoi(props.placingPoi === poi.type ? null : poi.type)}
            />
          )
        }
      >
        <Title
          editing={props.editing}
          value={poi.name}
          onChange={(name) => props.onUpdatePoi(poi.id, { name })}
        />
        <div className="swatch-row">
          <span className="dot" style={{ background: POI_TYPES[poi.type].color }} />
          {props.editing ? (
            <select
              value={poi.type}
              onChange={(e) => props.onUpdatePoi(poi.id, { type: e.target.value as PoiType })}
            >
              {POI_TYPE_LIST.map((t) => (
                <option key={t} value={t}>
                  {POI_TYPES[t].label}
                </option>
              ))}
            </select>
          ) : (
            <span className="small">{POI_TYPES[poi.type].label}</span>
          )}
          <span className="muted small">
            {Math.round(poi.x)}, {Math.round(poi.y)}
          </span>
        </div>
      </DetailHead>

      <div className="panel-body">
        <div className="field">
          <label>Fica em</label>
          {owner ? (
            <button
              className="row row--inline"
              onClick={() => props.nav.go({ kind: 'territory', slot: owner.slot })}
            >
              <span className="dot" style={{ background: owner.color }} />
              <span className="row-name">{owner.name}</span>
            </button>
          ) : (
            <p className="muted small">
              {props.editing
                ? 'Territorio sem dono. Pinte um pais por baixo e o ponto passa a ser dele sozinho.'
                : 'Territorio sem dono.'}
            </p>
          )}
        </div>

        {props.placeClimate && (
          <div className="field">
            <label>Clima</label>
            <p className="small poi-climate">
              {props.placeClimate(poi.x, poi.y) ?? 'Calculando o clima...'}
            </p>
          </div>
        )}

        <Field
          editing={props.editing}
          label="Descricao"
          value={poi.descricao}
          multiline
          onChange={(v) => props.onUpdatePoi(poi.id, { descricao: v })}
        />
        {props.editing && (
          <button className="danger" onClick={() => props.onDeletePoi(poi.id)}>
            Excluir ponto
          </button>
        )}
      </div>
    </aside>
  )
}

/* --------------------------------------------- o que o pais tem dentro */

/** Linha de ficha que leva a outra ficha (o bioma do pais, o pais do bioma). */
function LinkRow(props: {
  color: string
  name: string
  side: string
  title?: string
  onClick: () => void
}) {
  return (
    <li>
      <button className="row" title={props.title} onClick={props.onClick}>
        <span className="dot" style={{ background: props.color }} />
        <span className="row-name">{props.name}</span>
        <span className="muted small">{props.side}</span>
      </button>
    </li>
  )
}

/** Quantas linhas a ficha mostra antes do "ver todos". */
const SHORT_LIST = 10

/**
 * Os biomas do pais, lidos da pintura: a mistura por tipo numa barra e as
 * areas, da maior para a menor. Clicar leva a ficha da area (e voltar, de
 * volta ao pais).
 */
function CountryBiomes(props: DetailProps & { slot: number }) {
  const [all, setAll] = useState(false)
  const overlap = props.biomeOverlap()
  const rows: { b: BiomeArea; km2: number }[] = []
  for (const b of props.world.biomes) {
    const km2 = overlap.get(b.slot)?.get(props.slot)
    if (km2) rows.push({ b, km2 })
  }
  rows.sort((a, c) => c.km2 - a.km2)
  const land = props.territoryStats.get(props.slot)?.km2 ?? 0
  const byType = new Map<BiomeType, number>()
  for (const r of rows) byType.set(r.b.type, (byType.get(r.b.type) ?? 0) + r.km2)
  const mix = [...byType].sort((a, c) => c[1] - a[1])
  const covered = rows.reduce((sum, r) => sum + r.km2, 0)
  const shown = all ? rows : rows.slice(0, SHORT_LIST)

  return (
    <section>
      <h3 className="section-title">
        Biomas <span className="badge">{rows.length}</span>
      </h3>
      {rows.length === 0 ? (
        <p className="muted small">
          Nenhum bioma pintado aqui ainda
          {props.editing ? ': pinte um na aba Biomas, ou aplique a sugestão do Relevo.' : '.'}
        </p>
      ) : (
        <>
          <div className="mix-bar" role="img" aria-label="Mistura de biomas do país">
            {mix.map(([type, km2]) => (
              <span
                key={type}
                style={{ background: BIOMES[type].color, flexGrow: km2 }}
                title={BIOMES[type].label + ' · ' + percent(km2, land)}
              />
            ))}
            {land > covered && (
              <span
                className="mix-bar-rest"
                style={{ flexGrow: land - covered }}
                title={'Sem bioma · ' + percent(land - covered, land)}
              />
            )}
          </div>
          <p className="mix-legend small">
            {mix
              .filter(([, km2]) => km2 / land >= 0.03)
              .map(([type, km2]) => (
                <span key={type}>
                  <span className="dot" style={{ background: BIOMES[type].color }} />
                  {BIOMES[type].label} {percent(km2, land)}
                </span>
              ))}
          </p>
          <ul className="list">
            {shown.map(({ b, km2 }) => (
              <LinkRow
                key={b.slot}
                color={BIOMES[b.type].color}
                name={b.name}
                side={percent(km2, land)}
                title={BIOMES[b.type].label + ' · ' + formatKm2(km2) + ' neste país'}
                onClick={() => props.nav.go({ kind: 'biome', slot: b.slot })}
              />
            ))}
          </ul>
          {rows.length > SHORT_LIST && (
            <button className="chip" onClick={() => setAll(!all)}>
              {all ? 'Mostrar menos' : 'Ver todos os ' + rows.length}
            </button>
          )}
        </>
      )}
    </section>
  )
}

/**
 * Em que paises a area de bioma cai, e quanto dela em cada um. Uma area
 * automatica fica num pais so (a sugestao corta na fronteira); a pintada a
 * mao pode atravessar varios.
 */
function BiomeCountries(props: DetailProps & { b: BiomeArea }) {
  const inner = props.biomeOverlap().get(props.b.slot)
  const total = props.biomeStats.get(props.b.slot)?.km2 ?? 0
  const rows = props.world.territories
    .filter((t) => t.kind === 'country' && inner?.get(t.slot))
    .map((t) => ({ t, km2: inner!.get(t.slot)! }))
    .sort((a, c) => c.km2 - a.km2)
  const outside = total - rows.reduce((sum, r) => sum + r.km2, 0)
  if (total === 0) return null

  return (
    <section>
      <h3 className="section-title">
        {rows.length === 1 ? 'País' : 'Países'} <span className="badge">{rows.length}</span>
      </h3>
      {rows.length === 0 && <p className="muted small">Fora de qualquer país.</p>}
      <ul className="list">
        {rows.map(({ t, km2 }) => (
          <LinkRow
            key={t.slot}
            color={t.color}
            name={t.name}
            side={rows.length > 1 || outside / total > 0.001 ? percent(km2, total) : formatKm2(km2)}
            title={formatKm2(km2) + ' deste bioma'}
            onClick={() => props.nav.go({ kind: 'territory', slot: t.slot })}
          />
        ))}
      </ul>
      {rows.length > 0 && outside / total > 0.001 && (
        <p className="muted small">{percent(outside, total)} fora de qualquer país.</p>
      )}
    </section>
  )
}

/**
 * As aguas que encostam no territorio, lidas da pintura: para um pais, quem
 * banha a costa dele; para uma agua, os paises das margens e as outras aguas
 * com que ela se liga.
 */
function TerritoryWaters(props: DetailProps & { t: Territory }) {
  const { t } = props
  const near = props.territoryNeighbors.get(t.slot)
  const byName = (a: Territory, c: Territory) => a.name.localeCompare(c.name, 'pt-BR')
  const touching = props.world.territories.filter((o) => near?.has(o.slot))
  const countries = touching.filter((o) => o.kind === 'country').sort(byName)
  const waters = touching.filter((o) => o.kind === 'sea').sort(byName)
  const waterLabel = (w: Territory) => (w.hydro ? HYDRO_INFO[w.hydro].label : 'Água')
  const go = (o: Territory) => props.nav.go({ kind: 'territory', slot: o.slot })

  if (t.kind === 'country') {
    if (waters.length === 0) return null
    return (
      <section>
        <h3 className="section-title">
          Banhado por <span className="badge">{waters.length}</span>
        </h3>
        <ul className="list">
          {waters.map((w) => (
            <LinkRow key={w.slot} color={w.color} name={w.name} side={waterLabel(w)} onClick={() => go(w)} />
          ))}
        </ul>
      </section>
    )
  }

  const inland = t.hydro ? HYDRO_INFO[t.hydro].group !== 'salgadas' : false
  return (
    <>
      <section>
        <h3 className="section-title">
          {inland ? 'Países às margens' : 'Países banhados'}{' '}
          <span className="badge">{countries.length}</span>
        </h3>
        {countries.length === 0 && (
          <p className="muted small">Nenhum país encosta nesta água.</p>
        )}
        <ul className="list">
          {countries.map((c) => (
            <LinkRow key={c.slot} color={c.color} name={c.name} side="" onClick={() => go(c)} />
          ))}
        </ul>
      </section>
      {waters.length > 0 && (
        <section>
          <h3 className="section-title">
            Liga-se a <span className="badge">{waters.length}</span>
          </h3>
          <ul className="list">
            {waters.map((w) => (
              <LinkRow key={w.slot} color={w.color} name={w.name} side={waterLabel(w)} onClick={() => go(w)} />
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

/**
 * Pontos que caem dentro do territorio, lidos da pintura. A capital nao e um
 * campo de texto: e o ponto do tipo capital que estiver dentro das fronteiras,
 * e por isso o pais pode ter varias sem nenhum arranjo especial.
 */
function TerritoryPois(props: DetailProps & { slot: number }) {
  const inside = props.world.pois.filter((poi) => props.poiOwners.get(poi.id) === props.slot)
  const capitais = inside.filter((poi) => poi.type === 'capital')

  return (
    <section>
      <h3 className="section-title">
        Pontos <span className="badge">{inside.length}</span>
      </h3>

      {capitais.length > 0 && (
        <p className="small capitais">
          {capitais.length > 1 ? 'Capitais: ' : 'Capital: '}
          <strong>{capitais.map((c) => c.name).join(', ')}</strong>
        </p>
      )}

      {inside.length === 0 && (
        <p className="muted small">
          {props.editing
            ? 'Nenhum ainda. Escolha um tipo abaixo e clique dentro das fronteiras.'
            : 'Nenhum ainda.'}
        </p>
      )}

      <ul className="list">
        {inside.map((poi) => (
          <li key={poi.id}>
            <button
              className="row"
              onClick={() => props.nav.go({ kind: 'poi', id: poi.id })}
            >
              <span className="dot" style={{ background: POI_TYPES[poi.type].color }} />
              <span className="row-name">{poi.name}</span>
              <span className="muted small">{POI_TYPES[poi.type].label}</span>
            </button>
          </li>
        ))}
      </ul>

      {props.editing && (
      <div className="chips chips--add">
        {POI_TYPE_LIST.map((type) => (
          <button
            key={type}
            className={'chip' + (props.placingPoi === type ? ' active' : '')}
            title={'Adicionar ' + POI_TYPES[type].label.toLowerCase()}
            onClick={() => props.onPlacingPoi(props.placingPoi === type ? null : type)}
          >
            <span className="dot" style={{ background: POI_TYPES[type].color }} />+{' '}
            {POI_TYPES[type].label}
          </button>
        ))}
      </div>
      )}
    </section>
  )
}

/** O nome no alto da ficha: campo editando, titulo visualizando. */
function Title({
  editing,
  value,
  onChange,
}: {
  editing: boolean
  value: string
  onChange: (value: string) => void
}) {
  if (!editing) return <h2 className="title-text">{value}</h2>
  return <input className="title-input" value={value} onChange={(e) => onChange(e.target.value)} />
}

function Field({
  editing,
  label,
  value,
  multiline,
  onChange,
}: {
  editing: boolean
  label: string
  value?: string
  multiline?: boolean
  onChange: (value: string) => void
}) {
  // Visualizando, so aparece o que foi preenchido.
  if (!editing) {
    if (!value?.trim()) return null
    return (
      <div className="field">
        <label>{label}</label>
        <p className="field-text">{value}</p>
      </div>
    )
  }
  return (
    <div className="field">
      <label>{label}</label>
      {multiline ? (
        <textarea rows={4} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  )
}

/**
 * O tipo do mar (golfo, lago...) e o nome automatico. A deteccao propoe; o
 * usuario escolhe por cima, e pode voltar ao automatico.
 */
function HydroEditor(props: SidebarProps & { sea: Territory }) {
  const t = props.sea
  const guess = props.hydroGuess.get(t.slot)
  const auto = t.autoHydro !== false
  const taken = () => new Set(props.world.territories.map((x) => x.name.toLowerCase()))
  const withName = (hydro: HydroType): Partial<Territory> =>
    t.autoName ? { name: renameForType(t.name, hydro) ?? t.name } : {}
  return (
    <div className="hydro-row">
      <select
        value={t.hydro ?? ''}
        aria-label="Tipo de corpo d'agua"
        title={t.hydro ? HYDRO_INFO[t.hydro].hint : undefined}
        onChange={(e) => {
          const hydro = e.target.value as HydroType
          props.onUpdateTerritory(t.slot, {
            hydro,
            autoHydro: false,
            ...withName(hydro),
          })
        }}
      >
        {!t.hydro && <option value="">Tipo: a detectar</option>}
        {HYDRO_GROUPS.map(({ group, label }) => (
          <optgroup key={group} label={label}>
            {HYDRO_TYPES.filter((h) => HYDRO_INFO[h].group === group).map((h) => (
              <option key={h} value={h}>
                {HYDRO_INFO[h].label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {auto ? (
        <span
          className="badge"
          title={guess ? guess.reasons.join(' · ') : 'Pinte o mar para detectar'}
        >
          automático
        </span>
      ) : (
        <button
          className="chip"
          title={
            guess
              ? 'A detecção acha: ' + HYDRO_INFO[guess.hydro].label
              : 'Volta a seguir a forma pintada'
          }
          onClick={() =>
            props.onUpdateTerritory(t.slot, {
              autoHydro: true,
              ...(guess ? { hydro: guess.hydro, ...withName(guess.hydro) } : {}),
            })
          }
        >
          redetectar
        </button>
      )}
      {t.autoName !== true && t.hydro && (
        <button
          className="chip"
          title="Inventa um nome para este tipo e volta a acompanhar o tipo"
          onClick={() =>
            props.onUpdateTerritory(t.slot, {
              autoName: true,
              name: inventName(t.hydro!, taken()),
            })
          }
        >
          nome automático
        </button>
      )}
      {auto && guess && <p className="muted small hydro-why">{guess.reasons.join(' · ')}</p>}
    </div>
  )
}
