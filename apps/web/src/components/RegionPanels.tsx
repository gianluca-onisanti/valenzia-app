/*
 * As listas e fichas de regioes (continentes, regioes, sub-regioes) e de
 * estradas. A hierarquia nao e guardada: "esta em" e "contem" saem da
 * pintura, pela area em comum entre os niveis -- repintar ja muda a resposta.
 */
import { REGION_LEVELS, REGION_LEVEL_INFO, formatKm2, type RegionLevel } from '@valenzia/shared'
import type { Poi, Region, Road, Territory } from '../types'
import type { SlotStats } from './MapView'
import { ColorInput } from './DeferredInput'
import { ROAD_COLOR, poiOption, regionOption, roadOption, territoryOption, type MentionGroup } from './Mentions'
import { childLevel, containing, insideOf, parentLevel, type Share } from '../lib/regions'
import {
  Description,
  DetailHead,
  LinkRow,
  MentionedIn,
  NewButton,
  Title,
  type DetailProps,
  type ListProps,
} from './Sidebar'

/** O que o painel precisa saber das regioes e estradas (vem do editor). */
export interface RegionSidebarProps {
  regionStats: Record<RegionLevel, Map<number, SlotStats>>
  /**
   * Area em comum (km2) entre as regioes de `level` e os slots de `other`
   * (outro nivel, ou os territorios): regiao -> slot -> km2.
   */
  regionOverlap: (level: RegionLevel, other: RegionLevel | 'territory') => Map<number, Map<number, number>>
  /** A regiao de `level` no pixel (0 = nenhuma). */
  regionAt: (level: RegionLevel, x: number, y: number) => number
  onCreateRegion: (level: RegionLevel) => void
  onUpdateRegion: (level: RegionLevel, slot: number, patch: Partial<Region>) => void
  onDeleteRegion: (level: RegionLevel, slot: number) => void
  /** Arma a ferramenta Estrada (clique a clique no mapa). */
  onDrawRoad: () => void
  drawingRoad: boolean
  onUpdateRoad: (id: string, patch: Partial<Road>) => void
  onDeleteRoad: (id: string) => void
  roadKm: (road: Road) => number
  /** Os territorios que a estrada atravessa, na ordem. */
  roadSlots: (road: Road) => number[]
  /** Os pontos que a estrada liga (nas pontas ou junto do tracado). */
  roadPois: (road: Road) => Poi[]
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'pt-BR')

function pct(share: number): string {
  const p = share * 100
  return p >= 99.5 ? 'inteiro' : p < 1 ? '<1%' : Math.round(p) + '%'
}

export function formatRoadKm(km: number): string {
  return km < 10 ? km.toFixed(1).replace('.', ',') + ' km' : Math.round(km).toLocaleString('pt-BR') + ' km'
}

/** Regioes de um nivel, por slot. */
function regionsOf(regions: Region[], level: RegionLevel): Map<number, Region> {
  return new Map(regions.filter((r) => r.level === level).map((r) => [r.slot, r]))
}

/** Area (km2) de cada regiao de um nivel. */
function areas(props: RegionSidebarProps, level: RegionLevel): Map<number, number> {
  return new Map([...props.regionStats[level]].map(([slot, s]) => [slot, s.km2]))
}

/** Em que regioes do nivel de cima cada regiao deste nivel esta. */
function parentsOf(props: RegionSidebarProps, level: RegionLevel): Map<number, Share[]> {
  const up = parentLevel(level)
  if (!up) return new Map()
  return insideOf(props.regionOverlap(level, up), areas(props, level))
}

/* ------------------------------------------------------------- a lista */

export function RegionList(props: ListProps & RegionSidebarProps) {
  const regions = props.world.regions ?? []
  return (
    <>
      {props.editing && (
        <div className="chips region-new">
          {REGION_LEVELS.map((level) => (
            <button key={level} className="chip" onClick={() => props.onCreateRegion(level)}>
              + {REGION_LEVEL_INFO[level].novo}
            </button>
          ))}
        </div>
      )}
      {regions.length === 0 && (
        <p className="muted small hint">
          {props.editing
            ? 'Continentes, regiões e sub-regiões ficam por cima dos países, sem trocar nenhum. ' +
              'Cada nível é independente: uma região pode estar em dois continentes. ' +
              'O balde pega o país (ou a água) inteiro; o laço e o pincel recortam à mão.'
            : 'Nenhuma ainda.'}
        </p>
      )}
      {REGION_LEVELS.map((level) => {
        const list = regions.filter((r) => r.level === level)
        if (list.length === 0) return null
        const stats = props.regionStats[level]
        const parents = parentsOf(props, level)
        const upper = regionsOf(regions, parentLevel(level) ?? level)
        list.sort((a, b) => (stats.get(b.slot)?.km2 ?? 0) - (stats.get(a.slot)?.km2 ?? 0))
        return (
          <section key={level} className="region-section">
            <h4 className="biome-group-title">{REGION_LEVEL_INFO[level].plural}</h4>
            <ul className="list">
              {list.map((r) => {
                const s = stats.get(r.slot)
                const painting =
                  props.editing && props.activePaint.layer === level && props.activePaint.slot === r.slot
                const inside = (parents.get(r.slot) ?? []).flatMap((p) => upper.get(p.slot)?.name ?? [])
                return (
                  <li key={r.id}>
                    <button
                      className="row"
                      title={s ? formatKm2(s.km2) : 'Ainda sem pintura'}
                      onClick={() => {
                        props.onSelect({ kind: 'region', level, slot: r.slot })
                        if (props.editing) props.onPaintWith(level, r.slot)
                        if (s) props.onFrame(s)
                      }}
                    >
                      <span className="dot" style={{ background: r.color }} />
                      <span className="row-name">{r.name}</span>
                      {painting && <span className="badge badge--paint">ativo</span>}
                      <span className="muted small region-in">
                        {inside.length ? 'em ' + inside.join(' · ') : s ? formatKm2(s.km2) : '--'}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </>
  )
}

export function RoadList(props: ListProps & RegionSidebarProps) {
  const roads = [...(props.world.roads ?? [])].sort(byName)
  return (
    <>
      {props.editing && (
        <button className={'primary' + (props.drawingRoad ? ' active' : '')} onClick={props.onDrawRoad}>
          + Nova estrada
        </button>
      )}
      {props.editing && props.drawingRoad && (
        <p className="muted small hint">
          Clique no mapa a cada curva. <kbd>Enter</kbd> ou duplo clique termina, <kbd>Backspace</kbd> desfaz o
          último ponto, <kbd>Esc</kbd> cancela. A ponta gruda num ponto do mapa que estiver perto.
        </p>
      )}
      {roads.length === 0 && !props.drawingRoad && (
        <p className="muted small hint">
          {props.editing
            ? 'Estradas são ilustrativas: marcam por onde dá para andar com segurança. Aparecem tracejadas em vermelho quando se aproxima o mapa.'
            : 'Nenhuma ainda.'}
        </p>
      )}
      <ul className="list">
        {roads.map((road) => (
          <li key={road.id}>
            <button
              className="row"
              onClick={() => {
                props.onSelect({ kind: 'road', id: road.id })
                frameRoad(props, road)
              }}
            >
              <span className="road-swatch" style={{ borderColor: ROAD_COLOR }} />
              <span className="row-name">{road.name}</span>
              <span className="muted small">{formatRoadKm(props.roadKm(road))}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

/** Enquadra a estrada inteira (a caixa dos pontos). */
export function frameRoad(props: { onFrame: ListProps['onFrame'] }, road: Road) {
  const xs = road.points.map((p) => p[0])
  const ys = road.points.map((p) => p[1])
  const bbox = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }
  const anchor: [number, number] = [(bbox.x0 + bbox.x1) / 2, (bbox.y0 + bbox.y1) / 2]
  const w = bbox.x1 - bbox.x0 + 1
  const h = bbox.y1 - bbox.y0 + 1
  props.onFrame({ bbox, anchor, span: w, area: w * h })
}

/* ------------------------------------------------------------- as fichas */

type RegionDetailProps = DetailProps & RegionSidebarProps

export function RegionDetail(props: RegionDetailProps & { region: Region }) {
  const { region, world } = props
  const level = region.level
  const info = REGION_LEVEL_INFO[level]
  const stats = props.regionStats[level].get(region.slot)
  const regions = world.regions ?? []

  const up = parentLevel(level)
  const down = childLevel(level)
  const parents = up ? (parentsOf(props, level).get(region.slot) ?? []) : []
  const children = down ? (containing(parentsOf(props, down)).get(region.slot) ?? []) : []
  const upper = up ? regionsOf(regions, up) : new Map<number, Region>()
  const lower = down ? regionsOf(regions, down) : new Map<number, Region>()

  // Os paises (e aguas) dentro: quanto do pais cai na regiao.
  const countryArea = (slot: number) => props.territoryStats.get(slot)?.km2 ?? 0
  const byTerritory = props.regionOverlap(level, 'territory').get(region.slot) ?? new Map<number, number>()
  const territories = world.territories
    .flatMap((t) => {
      const km2 = byTerritory.get(t.slot)
      const whole = countryArea(t.slot)
      return km2 && whole ? [{ t, km2, share: km2 / whole }] : []
    })
    .filter((x) => x.share >= 0.01)
    .sort((a, b) => b.km2 - a.km2)
  const countries = territories.filter((x) => x.t.kind === 'country')
  const waters = territories.filter((x) => x.t.kind !== 'country')
  const pois = world.pois.filter((p) => props.regionAt(level, p.x, p.y) === region.slot)

  const related = (): MentionGroup[] => [
    { label: 'Países', items: countries.map((x) => territoryOption(x.t)) },
    ...(up ? [{ label: 'Está em', items: parents.flatMap((p) => upper.get(p.slot) ?? []).map(regionOption) }] : []),
    ...(down ? [{ label: 'Contém', items: children.flatMap((c) => lower.get(c.slot) ?? []).map(regionOption) }] : []),
    { label: 'Pontos', items: pois.map(poiOption) },
    { label: 'Águas', items: waters.map((x) => territoryOption(x.t)) },
  ]

  return (
    <aside className="panel">
      <DetailHead
        onBack={props.onBack}
        backLabel={props.nav.backTo ?? 'Regiões'}
        meta={
          <span className="detail-meta">
            <span>{info.label}</span>
            {stats && <span>{formatKm2(stats.km2)}</span>}
          </span>
        }
        action={props.editing && <NewButton label={info.novo} onClick={() => props.onCreateRegion(level)} />}
      >
        {props.editing ? (
          <>
            <Title editing value={region.name} onChange={(name) => props.onUpdateRegion(level, region.slot, { name })} />
            <div className="swatch-row">
              <ColorInput value={region.color} onChange={(color) => props.onUpdateRegion(level, region.slot, { color })} />
              <button className="chip" onClick={() => props.onPaintWith(level, region.slot)}>
                pintar com este
              </button>
            </div>
          </>
        ) : (
          <div className="detail-title">
            <span className="swatch" style={{ background: region.color }} />
            <Title editing={false} value={region.name} onChange={() => {}} />
          </div>
        )}
      </DetailHead>

      <div className="panel-body">
        {props.editing && !stats && (
          <p className="muted small hint">
            Pinte a área: o balde pega o país (ou a água) inteiro num clique; o laço e o pincel recortam à mão,
            só em terra.
          </p>
        )}
        {up && parents.length > 0 && (
          <div className="field">
            <label>Está em</label>
            <ul className="list">
              {parents.flatMap((p) => {
                const r = upper.get(p.slot)
                return r ? [<RegionRow key={r.id} {...props} r={r} side={pct(p.share)} />] : []
              })}
            </ul>
          </div>
        )}
        {down && children.length > 0 && (
          <div className="field">
            <label>{REGION_LEVEL_INFO[down].plural}</label>
            <ul className="list">
              {children.flatMap((c) => {
                const r = lower.get(c.slot)
                return r ? [<RegionRow key={r.id} {...props} r={r} side={c.share < 0.995 ? pct(c.share) + ' dela' : ''} />] : []
              })}
            </ul>
          </div>
        )}
        {countries.length > 0 && (
          <div className="field">
            <label>Países ({countries.length})</label>
            <ul className="list">
              {countries.map(({ t, share }) => (
                <LinkRow
                  key={t.slot}
                  color={t.color}
                  name={t.name}
                  side={share >= 0.995 ? '' : 'parcial · ' + pct(share)}
                  onClick={() => props.nav.go({ kind: 'territory', slot: t.slot })}
                />
              ))}
            </ul>
          </div>
        )}
        {waters.length > 0 && (
          <div className="field">
            <label>Águas</label>
            <ul className="list">
              {waters.map(({ t }) => (
                <LinkRow
                  key={t.slot}
                  color={t.color}
                  name={t.name}
                  side=""
                  onClick={() => props.nav.go({ kind: 'territory', slot: t.slot })}
                />
              ))}
            </ul>
          </div>
        )}
        {pois.length > 0 && (
          <div className="field">
            <label>Pontos ({pois.length})</label>
            <ul className="list">
              {pois.sort(byName).map((p) => (
                <LinkRow key={p.id} color="#5b5246" name={p.name} side="" onClick={() => props.nav.go({ kind: 'poi', id: p.id })} />
              ))}
            </ul>
          </div>
        )}

        <Description
          key={region.id}
          {...props}
          value={region.descricao}
          onChange={(v) => props.onUpdateRegion(level, region.slot, { descricao: v })}
          related={related}
          selfId={region.id}
          tip="países, regiões, pontos e águas daqui"
        />
        {!props.editing && <MentionedIn {...props} id={region.id} />}
        {props.editing && (
          <button className="danger" onClick={() => props.onDeleteRegion(level, region.slot)}>
            Excluir {info.label.toLowerCase()}
          </button>
        )}
      </div>
    </aside>
  )
}

function RegionRow(props: RegionDetailProps & { r: Region; side: string }) {
  const { r } = props
  return (
    <LinkRow
      color={r.color}
      name={r.name}
      side={props.side}
      onClick={() => props.nav.go({ kind: 'region', level: r.level, slot: r.slot })}
    />
  )
}

export function RoadDetail(props: RegionDetailProps & { road: Road }) {
  const { road, world } = props
  const bySlot = new Map(world.territories.map((t) => [t.slot, t]))
  const crossed = props.roadSlots(road).flatMap((slot) => bySlot.get(slot) ?? [])
  const linked = props.roadPois(road)
  const km = props.roadKm(road)

  const related = (): MentionGroup[] => [
    { label: 'Liga', items: linked.map(poiOption) },
    { label: 'Atravessa', items: crossed.map(territoryOption) },
    {
      label: 'Outras estradas',
      items: (world.roads ?? []).filter((r) => r.id !== road.id).map(roadOption),
    },
  ]

  return (
    <aside className="panel">
      <DetailHead
        onBack={props.onBack}
        backLabel={props.nav.backTo ?? 'Estradas'}
        meta={
          <span className="detail-meta">
            <span>Estrada</span>
            <span>{formatRoadKm(km)}</span>
          </span>
        }
        action={
          props.editing && <NewButton label="Nova estrada (clique no mapa)" active={props.drawingRoad} onClick={props.onDrawRoad} />
        }
      >
        {props.editing ? (
          <Title editing value={road.name} onChange={(name) => props.onUpdateRoad(road.id, { name })} />
        ) : (
          <div className="detail-title">
            <span className="road-swatch" style={{ borderColor: ROAD_COLOR }} />
            <Title editing={false} value={road.name} onChange={() => {}} />
          </div>
        )}
      </DetailHead>

      <div className="panel-body">
        {props.editing && (
          <p className="muted small hint">
            Arraste um vértice para mexer no traçado; <kbd>Alt</kbd>+clique na linha cria outro. Com a ferramenta
            Cortar, um clique na estrada a divide em dois trechos, cada um com a sua ficha.
          </p>
        )}
        {linked.length > 0 && (
          <div className="field">
            <label>Liga</label>
            <ul className="list">
              {linked.map((p) => (
                <LinkRow key={p.id} color="#5b5246" name={p.name} side="" onClick={() => props.nav.go({ kind: 'poi', id: p.id })} />
              ))}
            </ul>
          </div>
        )}
        {crossed.length > 0 && (
          <div className="field">
            <label>Atravessa</label>
            <ul className="list">
              {crossed.map((t: Territory) => (
                <LinkRow key={t.slot} color={t.color} name={t.name} side="" onClick={() => props.nav.go({ kind: 'territory', slot: t.slot })} />
              ))}
            </ul>
          </div>
        )}
        <Description
          key={road.id}
          {...props}
          value={road.descricao}
          onChange={(v) => props.onUpdateRoad(road.id, { descricao: v })}
          related={related}
          selfId={road.id}
          tip="pontos ligados e países atravessados"
        />
        {!props.editing && <MentionedIn {...props} id={road.id} />}
        {props.editing && (
          <button className="danger" onClick={() => props.onDeleteRoad(road.id)}>
            Excluir estrada
          </button>
        )}
      </div>
    </aside>
  )
}

/**
 * Na ficha do pais: em que continente, regiao e sub-regiao ele esta (a
 * partir de 5% da area dele), como links.
 */
export function CountryRegions(props: DetailProps & RegionSidebarProps & { slot: number }) {
  const whole = props.territoryStats.get(props.slot)?.km2 ?? 0
  const regions = props.world.regions ?? []
  if (!whole || regions.length === 0) return null
  const found: Region[] = []
  for (const level of [...REGION_LEVELS].reverse()) {
    const overlap = props.regionOverlap(level, 'territory')
    const mine = regionsOf(regions, level)
    const hits: { r: Region; km2: number }[] = []
    for (const [slot, r] of mine) {
      const km2 = overlap.get(slot)?.get(props.slot) ?? 0
      if (km2 / whole >= 0.05) hits.push({ r, km2 })
    }
    hits.sort((a, b) => b.km2 - a.km2)
    found.push(...hits.map((h) => h.r))
  }
  if (found.length === 0) return null
  return (
    <p className="detail-regions" title="Continente, região e sub-região">
      {found.map((r, i) => (
        <span key={r.id}>
          {i > 0 && ' · '}
          <button
            className="link-button"
            onClick={() => props.nav.go({ kind: 'region', level: r.level, slot: r.slot })}
          >
            {r.name}
          </button>
        </span>
      ))}
    </p>
  )
}
