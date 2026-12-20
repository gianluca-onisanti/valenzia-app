import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'
import {
  BIOME_TYPES as SUGGESTED_TYPES,
  DEFAULT_RELIEF,
  ELEVATION_OFFSET,
  PHASE_BIT,
  REGION_LEVELS,
  REGION_LEVEL_INFO,
  RELIEF_BY_CODE,
  RELIEF_INFO,
  TERRITORY_PHASE,
  pixelAreaByRow,
  type BodyMeta,
  type Phase,
  type RegionLevel,
  type ReliefSettings,
} from '@valenzia/shared'
import { MapView, type MapViewHandle, type SlotStats } from '../components/MapView'
import { Sidebar } from '../components/Sidebar'
import type { MentionEnv } from '../components/Mentions'
import { Toolbar } from '../components/Toolbar'
import { ToolDock, BRUSH_MAX, BRUSH_MIN } from '../components/ToolDock'
import { cutLayer, isRegionLayer } from '../lib/tools'
import { traceLayer } from '../lib/trace'
import { REGION_COLORS } from '../lib/regions'
import { nearestOnRoad, poisAlong, roadLengthKm, slotsAlong, splitRoad, type RoadPoint } from '../lib/roads'
import { labelAnchors } from '../lib/labels'
import {
  anchorsCrop,
  cropSlots,
  neighborsCrop,
  type LayerChange,
  type LayerDirty,
} from '../lib/incremental'
import { IsolatedView } from '../components/IsolatedView'
import { GlobeView, type GlobeLines } from '../components/GlobeView'
import { borderStroke, drawScene, hasBorder, toShape, type Shape } from '../lib/vectorPaint'
import { BodySettingsDialog } from '../components/BodySettingsDialog'
import { ReprojectDialog } from '../components/ReprojectDialog'
import { ReliefPanel } from '../components/ReliefPanel'
import {
  createReliefCanvas,
  paintProgressive,
  reliefOverlay,
  type ReliefCanvas,
  type ReliefSources,
  type ReliefView,
} from '../lib/reliefPaint'
import { ClimateGrid, describeClimate, describePlace } from '../lib/climate'
import { createReliefRunner, type ReliefRequest } from '../lib/reliefWorker'
import { GROUND_LAND, GROUND_WATER } from '../lib/relief'
import { applySuggestion } from '../lib/applyBiomes'
import { useBody, type LoadedBody } from '../hooks/useBody'
import { BIOMES, COUNTRY_COLORS, SEA_COLORS, ZONE_COLORS } from '../lib/biomes'
import { POI_TYPES, POI_TYPE_LIST } from '../lib/poiTypes'
import {
  Journal,
  cleanLayer,
  clearSlot,
  composeIntoTexture,
  hexToRgb,
  materialPalette,
  measurePhases,
  measureSlots,
  slotNeighbors,
  slotOverlap,
  paintComposite,
  reconcileTerrain,
  rectOf,
  replaceValue,
  terrainSpecks,
  territorySlivers,
  syncPhases,
  unionRect,
  type Palette,
  type PhaseTotals,
  type SliverReport,
  type SpeckReport,
  type Stencil,
  type ViewOptions,
} from '../lib/layers'
import { seaColorOf, withSeaWater } from '../lib/seaColor'
import { createScanner } from '../lib/scanWorker'
import {
  classifySeas,
  detailWater,
  inventName,
  isAutoSea,
  planStructure,
  renameForType,
  type HydroGuess,
} from '../lib/hydro'
import { api, ApiError } from '../lib/api'
import {
  clearDraft,
  decodeLayer,
  downloadBlob,
  encodeLayer,
  newId,
  normalizeWorld,
  readDraft,
  saveDraft,
  saveDraftThumb,
  LayerSizeError,
  slug,
  thumbnailOf,
} from '../lib/store'
import type {
  BiomeArea,
  BiomeType,
  Material,
  PaintLayer,
  Poi,
  PoiType,
  Rect,
  Region,
  Road,
  Selection,
  Territory,
  TerritoryKind,
  Tool,
  CutMode,
  World,
} from '../types'
import { distanceKm, nearestSlot, touchingSlots, type Places } from '../lib/places'

/** Teto de memoria do desfazer; um balde grande sozinho ja pesa megabytes. */
const HISTORY_BUDGET = 120 * 1024 * 1024

/** Semente nova para o gerador de relevo. */
const randomSeed = () => Math.floor(Math.random() * 2 ** 31)

/** A classe de relevo de um codigo de marca (0 e os desconhecidos: null). */
function reliefInfoOf(code: number) {
  const id = RELIEF_BY_CODE.get(code)
  return id ? RELIEF_INFO[id] : null
}
/** Fiapo e chao sem dono colado num territorio com ate tantos pixels. */
const SLIVER_MAX = 64
/** Teto da textura do globo, em pixels (~64 MB de RGBA). */
const GLOBE_TEXTURE_PIXELS = 4096 * 2048 * 2
/** Largura da previa do atlas. */
const THUMB_WIDTH = 512
/** localStorage: a protecao de vizinhos fica como o usuario deixou. */
const PROTECT_KEY = 'valenzia:nao-invadir'
/** localStorage: a hidrografia automatica (experimental) ligada ou nao. */
/** Slots tocados numa camada e a caixa dos pixels mudados. */
interface Touched {
  slots: Set<number>
  rect: Rect | null
}
const emptyTouched = (): Touched => ({ slots: new Set(), rect: null })

const HYDRO_KEY = 'valenzia:hidrografia'

/**
 * A hidrografia nao roda a cada pincelada (varrer o mapa custa ~0,5 s): so
 * ao salvar, ou quando o usuario pede (Detectar agora, na aba Mares).
 */
type HydroMode = 'detect' | 'save'

/** O recorte de um territorio sem vizinhos (ainda sem pintura). */
const NO_NEIGHBORS: ReadonlySet<number> = new Set()

/** Area, caixa, ponto do nome e contorno de cada regiao de um nivel. */
export interface RegionLevelInfo {
  stats: Map<number, SlotStats>
  shapes: Map<number, Shape>
}
export type RegionInfo = Record<RegionLevel, RegionLevelInfo>

const emptyRegionInfo = (): RegionInfo =>
  Object.fromEntries(REGION_LEVELS.map((l) => [l, { stats: new Map(), shapes: new Map() }])) as RegionInfo

/**
 * Mede e traca uma camada de regiao inteira. As regioes mudam pouco (e de
 * uma vez, com o balde), entao nao vale o tracado incremental dos paises.
 */
function measureRegionLayer(layer: Uint16Array, width: number, height: number, rowArea: Float64Array): RegionLevelInfo {
  const out: RegionLevelInfo = { stats: new Map(), shapes: new Map() }
  if (!layer.some((v) => v !== 0)) return out
  const raw = measureSlots(layer, width, rowArea)
  const anchors = labelAnchors(layer, width, height)
  for (const [slot, m] of raw) {
    const a = anchors.get(slot)
    out.stats.set(slot, {
      area: m.area,
      km2: m.km2,
      bbox: m.bbox,
      anchor: a?.anchor ?? [m.bbox.x0, m.bbox.y0],
      span: a?.span ?? 1,
    })
  }
  for (const [slot, loops] of traceLayer(layer, width, height)) {
    const shape = toShape(loops)
    if (shape) out.shapes.set(slot, shape)
  }
  return out
}

/** Os pontos (POI) a ate tantos pixels do mapa do tracado contam como ligados. */
const ROAD_POI_TOL = 3

export function MapEditorPage() {
  const { bodyId = '' } = useParams()
  const [reloadKey, setReloadKey] = useState(0)
  const state = useBody(bodyId, reloadKey)

  if (state.status === 'loading') return <Splash title="Carregando" message={state.step} />
  if (state.status === 'error') {
    return (
      <Splash
        title={state.notFound ? 'Mapa não encontrado' : 'Deu ruim'}
        message={state.message}
        back
      />
    )
  }
  // A chave remonta o editor inteiro ao recarregar: nenhum estado velho sobra.
  return (
    <Editor
      key={bodyId + ':' + reloadKey}
      body={state.body}
      onReload={() => setReloadKey((k) => k + 1)}
    />
  )
}

const NEW_NAME: Record<TerritoryKind, string> = {
  country: 'Novo país',
  sea: 'Nova água',
  zone: 'Nova zona',
}

const NEW_COLORS: Record<TerritoryKind, string[]> = {
  country: COUNTRY_COLORS,
  sea: SEA_COLORS,
  zone: ZONE_COLORS,
}

const NEW_MATERIAL: Record<Phase, { name: string; color: string }> = {
  solid: { name: 'Nova rocha', color: '#9b8466' },
  liquid: { name: 'Novo líquido', color: '#3f7fa5' },
  gas: { name: 'Novo gás', color: '#d8c3a0' },
}

function Editor({ body, onReload }: { body: LoadedBody; onReload: () => void }) {
  const { base } = body
  const navigate = useNavigate()
  const location = useLocation()
  const mapRef = useRef<MapViewHandle>(null)

  // As camadas sao grandes demais para viverem no estado do React: ficam em
  // refs e sao alteradas no lugar; o que dispara redesenho e o retangulo sujo.
  const layers = useRef({ territory: body.territory, biome: body.biome, relief: body.relief }).current
  /** As camadas das regioes, uma por nivel (ver useBody). */
  const regionLayers = useRef(body.regions).current
  /** Os niveis que vao no Salvar: os que o servidor ja tem e os pintados aqui. */
  const regionsUsed = useRef(new Set<RegionLevel>(body.storedRegions))
  /** A altitude gerada (null ate a primeira geracao). Trocada inteira a cada geracao. */
  const elevationRef = useRef<Uint16Array | null>(body.elevation)
  /** A sombra das encostas da altitude atual (vem pronta do worker). */
  const shadeRef = useRef<Uint8Array | null>(null)
  /**
   * A altitude gerada nesta sessao e ainda nao salva, ja em PNG (o worker
   * codifica). A que veio do servidor nao precisa ir de volta.
   */
  const elevationPng = useRef<Promise<Blob | null> | null>(null)

  const [meta, setMeta] = useState<BodyMeta>(body.doc)
  const [rawWorld, setWorld] = useState<World>(() => ({
    name: body.doc.name,
    materials: body.doc.materials,
    territories: body.doc.territories,
    biomes: body.doc.biomes,
    pois: body.doc.pois,
    regions: body.doc.regions ?? [],
    roads: body.doc.roads ?? [],
    relief: body.doc.relief ?? null,
  }))
  /**
   * Todo mar tem a cor da agua (ver seaColor.ts), inclusive os gravados com
   * outra cor: a tela, o globo e o que se salva ja saem assim.
   */
  const world = useMemo(() => withSeaWater(rawWorld), [rawWorld])
  const [loading, setLoading] = useState(true)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  /** Alguem salvou este mapa em outro lugar: salvar daqui sobrescreveria. */
  const [conflict, setConflict] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [reprojectOpen, setReprojectOpen] = useState(false)
  const [parent, setParent] = useState<{ id: string; name: string } | null>(null)

  const [selection, setSelection] = useState<Selection>(null)
  /** Slot aberto no recorte isolado, ou null com o modal fechado. */
  const [isolated, setIsolated] = useState<number | null>(null)
  // Mover e o padrao: so navega, nao altera nada do mundo por acidente.
  const [tool, setTool] = useState<Tool>('move')
  const [brushSize, setBrushSize] = useState(12)
  const [cutMode, setCutMode] = useState<CutMode>('area')
  // Preservar vizinhos: lembrado neste navegador, porque e um jeito de
  // trabalhar (desenhar o mapa do zero x mexer no meio de uma campanha).
  const [protect, setProtect] = useState(() => localStorage.getItem(PROTECT_KEY) === '1')
  useEffect(() => {
    localStorage.setItem(PROTECT_KEY, protect ? '1' : '0')
  }, [protect])
  /** O globo: o editor continua montado por tras, com os mesmos arrays. */
  const [globe, setGlobe] = useState(false)
  /**
   * Visualizacao ou edicao -- um modo so, para o mapa e o globo (que sao so
   * duas vistas do mesmo corpo). O mapa sempre abre em visualizacao: navegar,
   * clicar e ler as fichas. Editar mostra as ferramentas, os campos e os
   * atalhos de pintura, nas duas vistas.
   */
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (!editing) setPlacingPoi(null)
  }, [editing])
  /**
   * O modo Relevo: marcar o que cada regiao e (cordilheira, planalto, fossa...)
   * e gerar altitude, clima e a sugestao de biomas. So editando.
   */
  const [reliefMode, setReliefMode] = useState(false)
  const [reliefView, setReliefView] = useState<ReliefView>('marcas')
  /** As marcas ou o terreno mudaram depois da ultima geracao. */
  const [reliefStale, setReliefStale] = useState(false)
  const [reliefProgress, setReliefProgress] = useState<string | null>(null)
  const [climate, setClimate] = useState<ClimateGrid | null>(null)
  const [suggestion, setSuggestion] = useState<{
    pixels: Uint8Array
    areas: number
    types: number
  } | null>(null)
  /** Sobe quando a altitude, o clima ou a sugestao mudam: o desenho e refeito. */
  const [reliefVersion, setReliefVersion] = useState(0)
  /** Ferramenta e tinta de antes de entrar no modo, para voltar a elas. */
  const beforeRelief = useRef<{ paint: { layer: PaintLayer; slot: number }; tool: Tool } | null>(null)
  const reliefCanvas = useRef<ReliefCanvas | null>(null)
  const reliefRunner = useMemo(() => createReliefRunner(), [])
  useEffect(() => () => reliefRunner.dispose(), [reliefRunner])
  /** Apagar e alvo de pintura: o laco e o balde e que dizem onde. */
  const [erasing, setErasing] = useState(false)
  const [activePaint, setActivePaint] = useState<{ layer: PaintLayer; slot: number }>({
    layer: 'territory',
    slot: 0,
  })
  // O relevo sombreado vem ligado: so aparece quando o corpo tem altitude gerada.
  const [view, setView] = useState<ViewOptions>({
    mode: 'biomas',
    showBorders: true,
    reliefShade: true,
    regionLevel: 'continente',
    regionHints: true,
  })
  /** A ultima visao fora de Regioes: voltar a pintar paises volta a ela. */
  const lastMode = useRef<ViewOptions['mode']>('biomas')
  if (view.mode !== 'regioes') lastMode.current = view.mode
  const [showLabels, setShowLabels] = useState(true)
  const [showGuides, setShowGuides] = useState(false)
  const [showPois, setShowPois] = useState(true)
  const [placingPoi, setPlacingPoi] = useState<PoiType | null>(null)
  const [visiblePoiTypes, setVisiblePoiTypes] = useState<Set<PoiType>>(
    () => new Set(POI_TYPE_LIST),
  )
  const togglePoiType = useCallback(
    (type: PoiType) =>
      setVisiblePoiTypes((current) => {
        const next = new Set(current)
        if (next.has(type)) next.delete(type)
        else next.add(type)
        return next
      }),
    [],
  )
  const [paletteVersion, setPaletteVersion] = useState(0)
  const [territoryStats, setTerritoryStats] = useState<Map<number, SlotStats>>(new Map())
  /** Quem faz fronteira com quem, na camada de territorio (ver slotNeighbors). */
  const [territoryNeighbors, setTerritoryNeighbors] = useState<Map<number, Set<number>>>(new Map())
  const [biomeStats, setBiomeStats] = useState<Map<number, SlotStats>>(new Map())
  const [materialStats, setMaterialStats] = useState<Map<number, { area: number; km2: number }>>(
    new Map(),
  )
  const [phaseTotals, setPhaseTotals] = useState<PhaseTotals>(() => measurePhases(base))
  const [historyDepth, setHistoryDepth] = useState(0)
  /** Sobe a cada remedicao: avisa que a pintura mudou de baixo dos pontos. */
  const [layerVersion, setLayerVersion] = useState(0)
  /** O que mudou na ultima remedicao, para o mapa so retracar isso. */
  const [layerDirty, setLayerDirty] = useState<LayerDirty | null>(null)
  const versionRef = useRef(0)
  /**
   * Por camada, desde a ultima medicao: os slots tocados (o journal sabe
   * quais) e a caixa dos pixels mudados; null = nao se sabe, mede tudo.
   */
  const dirtyRef = useRef<{ territory: Touched | null; biome: Touched | null }>({
    territory: null,
    biome: null,
  })
  /** A ultima medicao, base da seguinte. */
  const statsRef = useRef<{
    territory: Map<number, SlotStats>
    biome: Map<number, SlotStats>
    neighbors: Map<number, Set<number>>
  }>({ territory: new Map(), biome: new Map(), neighbors: new Map() })
  /** So o terreno: tracar a costa inteira custa caro, nao da para fazer a toa. */
  const [terrainVersion, setTerrainVersion] = useState(0)

  /**
   * Hidrografia automatica (experimental): a agua isolada vira lago sozinha e
   * cada mar ganha um tipo (golfo, baia...). Lembrada neste navegador.
   */
  const [hydroAuto, setHydroAuto] = useState(() => localStorage.getItem(HYDRO_KEY) !== '0')
  useEffect(() => {
    localStorage.setItem(HYDRO_KEY, hydroAuto ? '1' : '0')
  }, [hydroAuto])
  /** O que a deteccao acha de cada mar pintado, mesmo dos escolhidos a mao. */
  const [hydroGuess, setHydroGuess] = useState<Map<number, HydroGuess>>(new Map())

  /** Um passo pode mexer em mais de uma camada: carvar mar apaga o pais. */
  const history = useRef<{ journal: Journal; layer: PaintLayer }[][]>([])
  /** Mares criados sozinhos em cada passo: desfazer o passo os tira do mundo. */
  const createdBy = useRef(new WeakMap<object, number[]>())
  /** Passos que tambem mudaram a lista do mundo (aplicar biomas): como voltar. */
  const worldUndo = useRef(new WeakMap<object, (w: World) => World>())
  const statsTimer = useRef<number | null>(null)
  const draftTimer = useRef<number | null>(null)
  /** Contornos e medidas das regioes, refeitos por nivel quando a pintura assenta. */
  const [regionInfo, setRegionInfo] = useState<RegionInfo>(emptyRegionInfo)
  const regionTimer = useRef<number | null>(null)
  const regionDirty = useRef(new Set<RegionLevel>())

  /** Area de um pixel em cada linha, pelo raio do corpo. */
  const rowArea = useMemo(
    () => pixelAreaByRow(base.width, base.height, meta.radiusKm),
    [base.width, base.height, meta.radiusKm],
  )

  // A tabela de fases tem de acompanhar os materiais antes de qualquer
  // pintura ou desenho que dependa dela.
  useLayoutEffect(() => {
    syncPhases(base, world.materials)
  }, [base, world.materials])

  const layerOf = useCallback(
    (which: PaintLayer) =>
      which === 'territory'
        ? layers.territory
        : which === 'biome'
          ? layers.biome
          : which === 'relief'
            ? layers.relief
            : which === 'terrain'
              ? base.terrain
              : regionLayers[which],
    [layers, base, regionLayers],
  )

  /** Remede e retraca os niveis de regiao mexidos, depois que a mao para. */
  const refreshRegions = useCallback(
    (levels: Iterable<RegionLevel> = REGION_LEVELS) => {
      for (const l of levels) regionDirty.current.add(l)
      if (regionTimer.current) clearTimeout(regionTimer.current)
      regionTimer.current = window.setTimeout(() => {
        const dirty = [...regionDirty.current]
        regionDirty.current.clear()
        setRegionInfo((prev) => {
          const next = { ...prev }
          for (const l of dirty) next[l] = measureRegionLayer(regionLayers[l], base.width, base.height, rowArea)
          return next
        })
      }, 350)
    },
    [regionLayers, base, rowArea],
  )

  /* ------------------------------------------------------------- carregar */
  useEffect(() => {
    let cancelled = false
    /**
     * Passa um pano nas camadas (ver cleanLayer: so valores que nao sao de
     * ninguem, herdados de gravacoes antigas); diz o que achou e se algum
     * pixel mudou de fato.
     */
    function sweep(current: World): { note: string | null; changed: boolean } {
      const t = cleanLayer(
        layers.territory,
        base.width,
        base.height,
        current.territories.map((x) => x.slot),
      )
      const b = cleanLayer(
        layers.biome,
        base.width,
        base.height,
        current.biomes.map((x) => x.slot),
      )
      const sujeira = t.repaired + t.removed + b.repaired + b.removed
      const orfas = t.orphans.size + b.orphans.size
      const partes: string[] = []
      if (sujeira > 0) partes.push('Limpei ' + sujeira + ' pixels soltos das camadas')
      if (orfas > 0) {
        const px = [...t.orphans.values(), ...b.orphans.values()].reduce((a, c) => a + c, 0)
        partes.push(orfas + ' área(s) pintada(s) sem ficha (' + px + ' px) -- recrie a entidade ou apague')
      }
      return { note: partes.length ? partes.join('. ') : null, changed: sujeira > 0 }
    }

    async function load() {
      const draft = await readDraft(meta.id)
      if (draft && !cancelled) {
        // Rascunho feito sobre a versao que o servidor tem: e trabalho nao
        // salvo, volta sozinho. Feito sobre uma versao mais velha: alguem
        // salvou depois, entao a pessoa decide.
        const atual = draft.baseRevision === meta.revision
        const restaurar =
          atual ||
          confirm(
            'Há um rascunho deste mapa no navegador, feito sobre uma versão mais antiga ' +
              'do que a salva no servidor.\n\nOK restaura o rascunho (e salvar vai pedir ' +
              'para sobrescrever). Cancelar descarta o rascunho e fica com a versão do servidor.',
          )
        if (restaurar) {
          try {
            base.terrain.set(await decodeLayer(draft.terrain, base.width, base.height))
            layers.territory.set(await decodeLayer(draft.territory, base.width, base.height))
            layers.biome.set(await decodeLayer(draft.biome, base.width, base.height))
            if (draft.relief) layers.relief.set(await decodeLayer(draft.relief, base.width, base.height))
            for (const [level, blob] of Object.entries(draft.regions ?? {}) as [RegionLevel, Blob][]) {
              regionLayers[level].set(await decodeLayer(blob, base.width, base.height))
              regionsUsed.current.add(level)
            }
            if (draft.elevation) {
              elevationRef.current = await decodeLayer(draft.elevation, base.width, base.height)
              elevationPng.current = Promise.resolve(draft.elevation)
            }
            const restored = normalizeWorld(draft.world, world.materials)
            syncPhases(base, restored.materials)
            setWorld(restored)
            setDirty(true)
            setConflict(!atual)
            setTerrainVersion((v) => v + 1)
            setPaletteVersion((v) => v + 1)
            setStatus(sweep(restored).note ?? 'Rascunho do navegador restaurado')
            setLoading(false)
            return
          } catch (err) {
            // Rascunho de outro tamanho (o mapa foi convertido depois dele) ou
            // corrompido: segue com o que veio do servidor.
            if (err instanceof LayerSizeError) {
              await clearDraft(meta.id)
              setStatus('Rascunho descartado: era de antes de o mapa mudar de tamanho')
            }
          }
        } else {
          await clearDraft(meta.id)
        }
      }
      if (cancelled) return
      // So conta como alteracao o que mudou pixel. Um aviso (area pintada sem
      // ficha) nao deixa o mapa "nao salvo": salvar nao resolveria nada.
      const { note, changed } = sweep(world)
      if (note) setStatus(note)
      if (changed) setDirty(true)
      setLoading(false)
    }
    void load()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // O planeta pai, para o caminho "Planeta > Lua" no topo.
  useEffect(() => {
    if (!meta.parentId) {
      setParent(null)
      return
    }
    let alive = true
    api
      .getBody(meta.parentId)
      .then((p) => alive && setParent({ id: p.id, name: p.name }))
      .catch(() => alive && setParent(null))
    return () => {
      alive = false
    }
  }, [meta.parentId])

  // Veio do globo de um vizinho: abre o globo deste corpo assim que o mapa
  // estiver montado (a textura do globo e a do proprio mapa).
  const openGlobeOnArrival = (location.state as { globe?: boolean } | null)?.globe === true
  useEffect(() => {
    if (loading || !openGlobeOnArrival) return
    const timer = setTimeout(() => setGlobe(true), 50)
    return () => clearTimeout(timer)
  }, [loading, openGlobeOnArrival])

  useEffect(() => {
    if (!status) return
    const timer = setTimeout(() => setStatus(null), 4000)
    return () => clearTimeout(timer)
  }, [status])

  useEffect(() => {
    document.title = world.name + ' - Valenzia'
  }, [world.name])

  // Fechar a aba com trabalho nao salvo: o rascunho segura, mas avisa.
  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  /* ------------------------------------------------------------ medicoes */
  const recomputeStats = useCallback((full = false) => {
    // Quem chama direto (carregar, hidrografia) mexeu sem dizer onde: tudo.
    const dirty = full ? { territory: null, biome: null } : dirtyRef.current
    dirtyRef.current = { territory: emptyTouched(), biome: emptyTouched() }
    const prevAll = statsRef.current
    /**
     * So os slots que a pincelada tocou sao medidos (area, caixa, ponto do
     * nome), no recorte deles; os outros nao mudaram e ficam como estavam.
     * Sem saber o que mudou (ou mudou demais), mede o mapa inteiro.
     */
    const build = (
      layer: Uint16Array,
      prev: Map<number, SlotStats>,
      touched: Touched | null,
    ): { stats: Map<number, SlotStats>; change: LayerChange | null } => {
      if (touched && prev.size > 0) {
        touched.slots.delete(0)
        const empty = { layer: new Uint16Array(0), x0: 0, y0: 0, width: 0, height: 0 }
        if (touched.slots.size === 0) return { stats: prev, change: { slots: touched.slots, crop: empty } }
        // A caixa nova de um slot cabe na antiga somada a area mexida.
        const boxes = new Map<number, Rect>()
        for (const slot of touched.slots) {
          const box = unionRect(prev.get(slot)?.bbox ?? null, touched.rect)
          if (box) boxes.set(slot, box)
        }
        const crop = cropSlots(layer, base.width, base.height, touched.slots, boxes)
        if (crop) {
          const out = new Map(prev)
          for (const slot of touched.slots) out.delete(slot)
          if (crop.width > 0) {
            const rows = rowArea.subarray(crop.y0, crop.y0 + crop.height)
            const raw = measureSlots(crop.layer, crop.width, rows)
            const anchors = anchorsCrop(crop, layer, base.width)
            for (const [slot, m] of raw) {
              const bbox = rectOf(
                m.bbox.x0 + crop.x0,
                m.bbox.y0 + crop.y0,
                m.bbox.x1 + crop.x0,
                m.bbox.y1 + crop.y0,
              )
              const a = anchors.get(slot)
              out.set(slot, {
                area: m.area,
                km2: m.km2,
                bbox,
                anchor: a?.anchor ?? [bbox.x0, bbox.y0],
                span: a?.span ?? 1,
              })
            }
          }
          return { stats: out, change: { slots: touched.slots, crop } }
        }
      }
      const raw = measureSlots(layer, base.width, rowArea)
      const anchors = labelAnchors(layer, base.width, base.height)
      const out = new Map<number, SlotStats>()
      for (const [slot, m] of raw) {
        const a = anchors.get(slot)
        out.set(slot, {
          area: m.area,
          km2: m.km2,
          bbox: m.bbox,
          anchor: a?.anchor ?? [m.bbox.x0, m.bbox.y0],
          span: a?.span ?? 1,
        })
      }
      return { stats: out, change: null }
    }
    const t = build(layers.territory, prevAll.territory, dirty.territory)
    const b = build(layers.biome, prevAll.biome, dirty.biome)
    let neighbors = prevAll.neighbors
    if (!t.change) neighbors = slotNeighbors(layers.territory, base.width, base.height)
    else if (t.change.slots.size > 0) {
      neighbors = neighborsCrop(layers.territory, base.width, t.change.crop, t.change.slots, neighbors)
    }
    statsRef.current = { territory: t.stats, biome: b.stats, neighbors }
    if (t.stats !== prevAll.territory) setTerritoryStats(t.stats)
    if (neighbors !== prevAll.neighbors) setTerritoryNeighbors(neighbors)
    if (b.stats !== prevAll.biome) setBiomeStats(b.stats)
    // O terreno tem codigo 0 de verdade (e um material), entao conta a parte;
    // os totais por fase saem da mesma conta.
    const count = new Uint32Array(65536)
    const km = new Float64Array(65536)
    const terrain = base.terrain
    for (let y = 0; y < base.height; y++) {
      const row = y * base.width
      const a = rowArea[y]
      for (let x = 0; x < base.width; x++) {
        const code = terrain[row + x]
        count[code]++
        km[code] += a
      }
    }
    const mats = new Map<number, { area: number; km2: number }>()
    const phases: PhaseTotals = {
      pixels: { solid: 0, liquid: 0, gas: 0 },
      km2: { solid: 0, liquid: 0, gas: 0 },
    }
    for (let code = 0; code < 65536; code++) {
      if (count[code] === 0) continue
      mats.set(code, { area: count[code], km2: km[code] })
      const bit = base.phaseBit[code]
      const key =
        bit === PHASE_BIT.solid
          ? 'solid'
          : bit === PHASE_BIT.liquid
            ? 'liquid'
            : bit === PHASE_BIT.gas
              ? 'gas'
              : null
      if (!key) continue
      phases.pixels[key] += count[code]
      phases.km2[key] += km[code]
    }
    setMaterialStats(mats)
    setPhaseTotals(phases)
    const version = ++versionRef.current
    setLayerDirty({ version, territory: t.change, biome: b.change })
    setLayerVersion(version)
  }, [base, layers, rowArea])

  /**
   * Varrer os 7,7M de pixels e caro: so depois que a mao para. Com as partes
   * do passo, so os slots que ele tocou tem nome e contorno refeitos; sem
   * elas, refaz tudo.
   */
  const scheduleStats = useCallback(
    (parts?: { journal: Journal; layer: PaintLayer }[]) => {
      const dirty = dirtyRef.current
      if (!parts) {
        dirty.territory = null
        dirty.biome = null
      } else {
        for (const p of parts) {
          if (p.layer !== 'territory' && p.layer !== 'biome') continue
          const t = dirty[p.layer]
          if (!t) continue
          p.journal.touched(layerOf(p.layer), t.slots)
          t.rect = unionRect(t.rect, p.journal.area(base.width, base.height))
        }
      }
      if (statsTimer.current) clearTimeout(statsTimer.current)
      statsTimer.current = window.setTimeout(() => recomputeStats(), 350)
    },
    [recomputeStats, layerOf, base],
  )

  useEffect(() => {
    if (!loading) recomputeStats(true)
  }, [loading, recomputeStats])

  useEffect(() => {
    if (!loading) refreshRegions()
  }, [loading, refreshRegions])

  /**
   * De que pais e cada ponto. Nao e um vinculo guardado: e lido da camada de
   * territorio na coordenada do ponto. Assim, repintar uma fronteira ja troca
   * o dono da cidade, sem nada para sincronizar -- e um ponto no mar aberto
   * simplesmente nao tem dono.
   */
  const poiOwners = useMemo(() => {
    const owners = new Map<string, number>()
    for (const poi of world.pois) {
      const px = Math.floor(poi.x)
      const py = Math.floor(poi.y)
      const inside = px >= 0 && py >= 0 && px < base.width && py < base.height
      owners.set(poi.id, inside ? layers.territory[py * base.width + px] : 0)
    }
    return owners
    // layerVersion entra de proposito: a camada muda no lugar, sem nova
    // identidade que o React pudesse observar sozinho.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world.pois, layerVersion, base.width, base.height])

  /**
   * Quanto de cada bioma cai em cada pais (km2), lido da pintura como o dono
   * de um ponto. So e medido quando a ficha ou a lista pede, uma vez por
   * remedicao.
   */
  const overlapCache = useRef<{ version: number; data: Map<number, Map<number, number>> } | null>(null)
  const biomeOverlap = useCallback(() => {
    if (overlapCache.current?.version !== layerVersion) {
      overlapCache.current = {
        version: layerVersion,
        data: slotOverlap(layers.biome, layers.territory, base.width, base.height, rowArea),
      }
    }
    return overlapCache.current.data
  }, [layerVersion, layers, base, rowArea])

  /**
   * As perguntas de "onde" das mencoes (bioma sob um ponto, vizinhos de um
   * bioma, agua mais perto...). Cada conta pesada roda so quando a ficha
   * pede, uma vez por versao da pintura.
   */
  const places: Places = useMemo(() => {
    let neighbors: Map<number, Set<number>> | null = null
    let waters: Map<number, Set<number>> | null = null
    const nearestWater = new Map<string, { slot: number; km: number } | null>()
    const seas = new Uint8Array(65536)
    for (const t of world.territories) if (t.kind === 'sea') seas[t.slot] = 1
    const { width: W, height: H } = base
    const km = (ax: number, ay: number, bx: number, by: number) => distanceKm(ax, ay, bx, by, W, H, meta.radiusKm)
    return {
      biomeAt: (x, y) => {
        const px = Math.floor(x)
        const py = Math.floor(y)
        return px >= 0 && py >= 0 && px < W && py < H ? layers.biome[py * W + px] : 0
      },
      biomeNeighbors: () => (neighbors ??= slotNeighbors(layers.biome, W, H)),
      biomeWaters: () => (waters ??= touchingSlots(layers.biome, layers.territory, W, H, seas)),
      nearestWater: (x, y) => {
        // A ficha pergunta a cada tecla digitada: guarda por ponto.
        const key = x + ',' + y
        if (!nearestWater.has(key)) {
          const hit = nearestSlot(layers.territory, W, H, x, y, seas, Math.round(W / 8))
          nearestWater.set(key, hit ? { slot: hit.slot, km: km(x, y, hit.x, hit.y) } : null)
        }
        return nearestWater.get(key) ?? null
      },
      distanceKm: km,
    }
    // layerVersion entra de proposito: a pintura muda no lugar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layerVersion, layers, base, world.territories, meta.radiusKm])

  const palette: Palette = useMemo(() => {
    const maxT = world.territories.reduce((m, t) => Math.max(m, t.slot), 0)
    const territory = new Uint8Array((maxT + 1) * 3 + 3)
    const borderless = new Uint8Array(maxT + 1)
    for (const t of world.territories) {
      if (!hasBorder(t)) borderless[t.slot] = 1
      const [r, g, b] = hexToRgb(t.color)
      territory[t.slot * 3] = r
      territory[t.slot * 3 + 1] = g
      territory[t.slot * 3 + 2] = b
    }
    const maxB = world.biomes.reduce((m, b) => Math.max(m, b.slot), 0)
    const biome = new Uint8Array((maxB + 1) * 3 + 3)
    for (const b of world.biomes) {
      const [r, g, bl] = hexToRgb(BIOMES[b.type].color)
      biome[b.slot * 3] = r
      biome[b.slot * 3 + 1] = g
      biome[b.slot * 3 + 2] = bl
    }
    return { ...materialPalette(world.materials), territory, biome, borderless }
  }, [world.territories, world.biomes, world.materials])

  /**
   * A previa do atlas: a cara de planeta. Chao com texturas, biomas por cima e
   * fronteiras como linha -- sem pintar os paises nem escrever nomes --
   * qualquer que seja a visao em uso no editor. Sai do desenho vetorial, ja
   * no tamanho final; sem os contornos prontos, do raster reduzido.
   */
  const makeThumbnail = useCallback(
    async (materials: Material[]): Promise<Blob | null> => {
      const view = { mode: 'biomas' as const, showBorders: true }
      const scene = mapRef.current?.scene()
      if (!scene) {
        const raw = document.createElement('canvas')
        raw.width = base.width
        raw.height = base.height
        const rawCtx = raw.getContext('2d')
        if (!rawCtx) return null
        paintComposite(
          rawCtx,
          base,
          layers.territory,
          layers.biome,
          { ...palette, ...materialPalette(materials) },
          view,
          rectOf(0, 0, base.width - 1, base.height - 1),
        )
        return thumbnailOf(raw, THUMB_WIDTH)
      }
      const k = THUMB_WIDTH / base.width
      const canvas = document.createElement('canvas')
      canvas.width = THUMB_WIDTH
      canvas.height = Math.max(1, Math.round(base.height * k))
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.scale(k, k)
      drawScene(ctx, scene, { base, materials, view, scale: k, selection: null })
      return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'))
    },
    [base, layers, palette],
  )

  /* ----------------------------------------------------------- rascunho */
  /** As camadas das regioes em uso, em PNG (para o rascunho e o Salvar). */
  const encodeRegions = useCallback(async (): Promise<Partial<Record<RegionLevel, Blob>>> => {
    const levels = [...regionsUsed.current]
    const blobs = await Promise.all(levels.map((l) => encodeLayer(regionLayers[l], base.width, base.height)))
    return Object.fromEntries(levels.map((l, i) => [l, blobs[i]]))
  }, [regionLayers, base])

  const scheduleDraft = useCallback(
    (nextWorld: World) => {
      if (draftTimer.current) clearTimeout(draftTimer.current)
      draftTimer.current = window.setTimeout(async () => {
        const withRelief = nextWorld.relief != null
        const [terrain, territory, biome, relief, regions] = await Promise.all([
          encodeLayer(base.terrain, base.width, base.height),
          encodeLayer(layers.territory, base.width, base.height),
          encodeLayer(layers.biome, base.width, base.height),
          withRelief ? encodeLayer(layers.relief, base.width, base.height) : null,
          encodeRegions(),
        ])
        const elevationBlob = withRelief ? await elevationPng.current : null
        await saveDraft(meta.id, {
          world: nextWorld,
          terrain,
          territory,
          biome,
          relief,
          elevation: elevationBlob,
          regions,
          baseRevision: meta.revision,
        })
        // O atlas mostra a edicao em andamento, antes do Salvar.
        const thumb = await makeThumbnail(nextWorld.materials)
        if (thumb) await saveDraftThumb(meta.id, thumb)
      }, 4000)
    },
    [base, layers, meta.id, meta.revision, makeThumbnail, encodeRegions],
  )

  const touch = useCallback(
    (next: World) => {
      setDirty(true)
      scheduleDraft(next)
    },
    [scheduleDraft],
  )

  const updateWorld = useCallback(
    (recipe: (current: World) => World) => {
      setWorld((current) => {
        const next = recipe(current)
        touch(next)
        return next
      })
    },
    [touch],
  )

  /* ---------------------------------------------------------- pinturas */
  const pushHistory = useCallback((step: { journal: Journal; layer: PaintLayer }[]) => {
    const uteis = step.filter((p) => p.journal.size > 0)
    if (uteis.length === 0) return
    history.current.push(uteis)
    let bytes = history.current.reduce(
      (sum, s) => sum + s.reduce((n, p) => n + p.journal.bytes, 0),
      0,
    )
    while (history.current.length > 1 && bytes > HISTORY_BUDGET) {
      const saiu = history.current.shift()
      bytes -= saiu?.reduce((n, p) => n + p.journal.bytes, 0) ?? 0
    }
    setHistoryDepth(history.current.length)
  }, [])

  const onStrokeEnd = useCallback(
    (parts: { journal: Journal; layer: PaintLayer }[]) => {
      if (!parts.some((p) => p.journal.size > 0)) return
      pushHistory(parts)
      setDirty(true)
      const terrain = parts.some((p) => p.layer === 'terrain' && p.journal.size > 0)
      if (terrain) setTerrainVersion((v) => v + 1)
      // Marca nova (ou costa nova): a altitude gerada ficou para tras.
      if (parts.some((p) => p.layer === 'relief') || (terrain && elevationRef.current)) setReliefStale(true)
      scheduleStats(parts)
      const regionLevels = parts.flatMap((p) => (isRegionLayer(p.layer) && p.journal.size > 0 ? [p.layer] : []))
      for (const l of regionLevels) regionsUsed.current.add(l)
      if (regionLevels.length) refreshRegions(regionLevels)
      scheduleDraft(world)
    },
    [pushHistory, scheduleStats, scheduleDraft, world, refreshRegions],
  )

  /**
   * Um passo do desfazer que so muda a lista do mundo (estradas): sem pintura,
   * so o jeito de voltar.
   */
  const pushWorldStep = useCallback((revert: (w: World) => World) => {
    const step: { journal: Journal; layer: PaintLayer }[] = []
    history.current.push(step)
    worldUndo.current.set(step, revert)
    setHistoryDepth(history.current.length)
  }, [])

  const undo = useCallback(() => {
    const step = history.current.pop()
    if (!step) return
    let area: Rect | null = null
    scheduleStats(step)
    for (const parte of step) {
      parte.journal.revert(layerOf(parte.layer))
      area = unionRect(area, parte.journal.area(base.width, base.height))
    }
    const terreno = step.some((p) => p.layer === 'terrain')
    if (step.some((p) => p.layer === 'relief')) {
      // As marcas so aparecem na sobreposicao do modo Relevo.
      setReliefStale(true)
      setReliefVersion((v) => v + 1)
    }
    if (step.length) mapRef.current?.repaint(area, terreno)
    const regionLevels = step.flatMap((p) => (isRegionLayer(p.layer) ? [p.layer] : []))
    if (regionLevels.length) refreshRegions(regionLevels)
    setHistoryDepth(history.current.length)
    setDirty(true)
    if (terreno) setTerrainVersion((v) => v + 1)
    const revertWorld = worldUndo.current.get(step)
    if (revertWorld) {
      updateWorld(revertWorld)
      setSelection(null)
      setPaletteVersion((v) => v + 1)
    }
    // Os mares que a hidrografia criou neste passo saem junto com a pintura.
    const created = createdBy.current.get(step)
    if (created) {
      const gone = new Set(created)
      updateWorld((w) => ({ ...w, territories: w.territories.filter((t) => !gone.has(t.slot)) }))
      setSelection((sel) => (sel?.kind === 'territory' && gone.has(sel.slot) ? null : sel))
      setPaletteVersion((v) => v + 1)
    }
  }, [layerOf, base, scheduleStats, updateWorld, refreshRegions])

  /**
   * Arruma o mapa inteiro depois de uma mudanca de fase: um material que
   * virou liquido nao pode continuar com pais pintado por cima.
   */
  const reconcileAll = useCallback(
    (territories: Territory[]): { journal: Journal; layer: PaintLayer }[] => {
      const bits = new Map(territories.map((t) => [t.slot, PHASE_BIT[TERRITORY_PHASE[t.kind]]]))
      const jt = new Journal()
      const jb = new Journal()
      reconcileTerrain(
        base,
        layers.territory,
        layers.biome,
        rectOf(0, 0, base.width - 1, base.height - 1),
        (slot) => bits.get(slot) ?? 0,
        jt,
        jb,
      )
      return [
        { journal: jt, layer: 'territory' },
        { journal: jb, layer: 'biome' },
      ]
    },
    [base, layers],
  )

  /* ----------------------------------------------------------- entidades */
  const createTerritory = useCallback(
    (kind: TerritoryKind) => {
      updateWorld((w) => {
        const slot = w.territories.reduce((m, t) => Math.max(m, t.slot), 0) + 1
        const sameKind = w.territories.filter((t) => t.kind === kind).length
        const colors = NEW_COLORS[kind]
        const entity: Territory = {
          id: newId(),
          slot,
          name: NEW_NAME[kind],
          kind,
          // Mar tem a cor da agua, sempre.
          color: kind === 'sea' ? seaColorOf(w.materials) : colors[sameKind % colors.length],
          // Mar novo: o tipo e o nome saem da forma, depois do primeiro traco.
          ...(kind === 'sea' ? { autoHydro: true, autoName: true } : {}),
        }
        setSelection({ kind: 'territory', slot })
        setActivePaint({ layer: 'territory', slot })
        setErasing(false)
        setTool('lasso')
        return { ...w, territories: [...w.territories, entity] }
      })
    },
    [updateWorld],
  )

  const createBiome = useCallback(
    (type: BiomeType) => {
      updateWorld((w) => {
        const slot = w.biomes.reduce((m, b) => Math.max(m, b.slot), 0) + 1
        const sameType = w.biomes.filter((b) => b.type === type).length
        const entity: BiomeArea = {
          id: newId(),
          slot,
          name: BIOMES[type].label + (sameType ? ' ' + (sameType + 1) : ''),
          type,
        }
        setSelection({ kind: 'biome', slot })
        setActivePaint({ layer: 'biome', slot })
        setErasing(false)
        setTool('lasso')
        return { ...w, biomes: [...w.biomes, entity] }
      })
    },
    [updateWorld],
  )

  /**
   * Hidrografia automatica: organiza a agua isolada (lago novo, lago que
   * cresceu, lagos que se juntaram) e da o tipo de cada mar, renomeando os
   * de nome automatico. A pintura entra no desfazer: junto do traco que a
   * causou ou, no catalogo de quem entra em edicao, num passo proprio.
   */
  /** Rios, lagoas e enseadas, e quem esta em volta: o mapa os esconde de longe. */
  const detailWaterMap = useMemo(
    () => detailWater(world.territories, territoryNeighbors),
    [world.territories, territoryNeighbors],
  )

  const worldRef = useRef(world)
  worldRef.current = world
  const runHydro = useCallback(
    (mode: HydroMode): { territories: Territory[]; created: number } => {
      const w = worldRef.current
      const T = layers.territory
      const W = base.width
      const jt = new Journal()
      let x0 = Infinity
      let y0 = Infinity
      let x1 = -1
      let y1 = -1
      const paint = (pixels: Int32Array, slot: number) => {
        for (let k = 0; k < pixels.length; k++) {
          const i = pixels[k]
          if (T[i] === slot) continue
          jt.record(i, T[i])
          T[i] = slot
          const x = i % W
          const y = (i - x) / W
          if (x < x0) x0 = x
          if (x > x1) x1 = x
          if (y < y0) y0 = y
          if (y > y1) y1 = y
        }
      }
      let territories = w.territories
      const created: Territory[] = []
      const removed = new Set<number>()
      const taken = new Set(territories.map((t) => t.name.toLowerCase()))
      {
        const plan = planStructure(base, T, territories, meta.radiusKm)
        let next = territories.reduce((m, t) => Math.max(m, t.slot), 0) + 1
        const water = seaColorOf(w.materials)
        for (const c of plan.create) {
          const slot = next++
          paint(c.pixels, slot)
          const name = inventName(c.guess.hydro, taken)
          taken.add(name.toLowerCase())
          created.push({
            id: newId(),
            slot,
            name,
            kind: 'sea',
            color: water,
            hydro: c.guess.hydro,
            autoHydro: true,
            autoName: true,
          })
        }
        for (const e of plan.extend) paint(e.pixels, e.slot)
        for (const m of plan.merge) {
          paint(m.pixels, m.into)
          for (const s of m.from) removed.add(s)
        }
        territories = [...territories.filter((t) => !removed.has(t.slot)), ...created]
      }

      const guesses = classifySeas(base, T, territories, meta.radiusKm)
      setHydroGuess(guesses)
      let changed = created.length > 0 || removed.size > 0
      territories = territories.flatMap((t): Territory[] => {
        if (t.kind !== 'sea') return [t]
        const g = guesses.get(t.slot)
        if (!g) {
          // Lago automatico cuja agua sumiu (aterrado): sai junto.
          if (isAutoSea(t) && t.hydro) {
            removed.add(t.slot)
            changed = true
            return []
          }
          return [t]
        }
        let next = t
        if (t.autoHydro !== false && t.hydro !== g.hydro) next = { ...next, hydro: g.hydro }
        if (t.autoName === true && next.hydro) {
          let name = next.name
          // Ainda "Nova água": ganha o primeiro nome; depois, so troca o prefixo.
          if (!t.hydro) name = inventName(next.hydro, taken)
          else if (next.hydro !== t.hydro) name = renameForType(name, next.hydro) ?? name
          if (name !== next.name) {
            taken.add(name.toLowerCase())
            next = { ...next, name }
          }
        }
        if (next !== t) changed = true
        return [next]
      })

      if (jt.size > 0) {
        const part = { journal: jt, layer: 'territory' as PaintLayer }
        pushHistory([part])
        const step = history.current[history.current.length - 1]
        if (step && created.length) {
          createdBy.current.set(step, [...(createdBy.current.get(step) ?? []), ...created.map((t) => t.slot)])
        }
        mapRef.current?.repaint(rectOf(x0, y0, x1, y1), false)
      }
      if (!changed) {
        if (mode === 'detect') setStatus('Hidrografia em dia: nada novo')
        return { territories: w.territories, created: 0 }
      }
      updateWorld((cur) => ({ ...cur, territories }))
      setPaletteVersion((v) => v + 1)
      if (removed.size) {
        setSelection((sel) => (sel?.kind === 'territory' && removed.has(sel.slot) ? null : sel))
      }
      if (mode === 'detect') {
        setStatus(
          created.length === 0
            ? 'Hidrografia atualizada'
            : created.length === 1
              ? created[0].name + ' criado'
              : created.length + ' águas catalogadas',
        )
      }
      return { territories, created: created.length }
    },
    [base, layers, meta.radiusKm, pushHistory, updateWorld],
  )

  /** Detectar agora (aba Mares): o mesmo que o Salvar faz, sem salvar. */
  const detectHydro = useCallback(() => {
    runHydro('detect')
    recomputeStats(true)
  }, [runHydro, recomputeStats])

  // Editando, a ficha ja mostra o que a deteccao acha -- sem mudar nada no mapa.
  useEffect(() => {
    if (!editing || !hydroAuto || loading) return
    setHydroGuess(classifySeas(base, layers.territory, worldRef.current.territories, meta.radiusKm))
  }, [editing, hydroAuto, loading, base, layers, meta.radiusKm])

  const updateTerritory = useCallback(
    (slot: number, patch: Partial<Territory>) => {
      updateWorld((w) => ({
        ...w,
        territories: w.territories.map((t) => (t.slot === slot ? { ...t, ...patch } : t)),
      }))
      if (patch.color) setPaletteVersion((v) => v + 1)
    },
    [updateWorld],
  )

  const updateBiome = useCallback(
    (slot: number, patch: Partial<BiomeArea>) => {
      updateWorld((w) => ({
        ...w,
        // Mexeu na ficha: o bioma passa a ser seu (reaplicar nao o troca mais).
        biomes: w.biomes.map((b) => (b.slot === slot ? { ...b, ...patch, auto: false } : b)),
      }))
      if (patch.type) setPaletteVersion((v) => v + 1)
    },
    [updateWorld],
  )

  /** Excluir apaga tambem a tinta: senao sobrariam pixels de um dono morto. */
  const deleteEntity = useCallback(
    (which: 'territory' | 'biome', slot: number) => {
      const layer = which === 'territory' ? layers.territory : layers.biome
      const journal = new Journal()
      const dirtyRect = clearSlot(layer, base.width, slot, journal)
      pushHistory([{ journal, layer: which }])
      updateWorld((w) =>
        which === 'territory'
          ? { ...w, territories: w.territories.filter((t) => t.slot !== slot) }
          : { ...w, biomes: w.biomes.filter((b) => b.slot !== slot) },
      )
      setSelection(null)
      setIsolated((current) => (which === 'territory' && current === slot ? null : current))
      setActivePaint((p) => (p.layer === which && p.slot === slot ? { ...p, slot: 0 } : p))
      if (dirtyRect) mapRef.current?.repaint(dirtyRect)
      scheduleStats()
    },
    [layers, base.width, updateWorld, scheduleStats, pushHistory],
  )

  /* ------------------------------------------------------------ materiais */
  const createMaterial = useCallback(
    (phase: Phase) => {
      updateWorld((w) => {
        const code = w.materials.reduce((m, x) => Math.max(m, x.code), -1) + 1
        const material: Material = { code, ...NEW_MATERIAL[phase], phase }
        setActivePaint({ layer: 'terrain', slot: code })
        setErasing(false)
        setTool('lasso')
        return { ...w, materials: [...w.materials, material] }
      })
      setPaletteVersion((v) => v + 1)
    },
    [updateWorld],
  )

  const updateMaterial = useCallback(
    (code: number, patch: Partial<Material>) => {
      const phaseChanged = patch.phase !== undefined
      let territories: Territory[] = []
      updateWorld((w) => {
        territories = w.territories
        return {
          ...w,
          materials: w.materials.map((m) => (m.code === code ? { ...m, ...patch } : m)),
        }
      })
      setPaletteVersion((v) => v + 1)
      if (phaseChanged) {
        // A fase muda quem pode estar pintado em cima: arruma ja, num passo
        // so do desfazer (a fase em si volta pelo seletor).
        queueMicrotask(() => {
          const parts = reconcileAll(territories)
          if (parts.some((p) => p.journal.size > 0)) {
            pushHistory(parts)
            mapRef.current?.repaint(null)
          }
          setTerrainVersion((v) => v + 1)
          scheduleStats()
        })
      }
    },
    [updateWorld, reconcileAll, pushHistory, scheduleStats],
  )

  const deleteMaterial = useCallback(
    (code: number, replacement: number) => {
      const journal = new Journal()
      const dirtyRect = replaceValue(base.terrain, base.width, code, replacement, journal)
      const remaining = world.materials.filter((m) => m.code !== code)
      syncPhases(base, remaining)
      const parts = [{ journal, layer: 'terrain' as PaintLayer }, ...reconcileAll(world.territories)]
      pushHistory(parts)
      updateWorld((w) => ({ ...w, materials: w.materials.filter((m) => m.code !== code) }))
      setActivePaint((p) =>
        p.layer === 'terrain' && p.slot === code ? { layer: 'terrain', slot: replacement } : p,
      )
      setPaletteVersion((v) => v + 1)
      setTerrainVersion((v) => v + 1)
      if (dirtyRect) mapRef.current?.repaint(null, true)
      scheduleStats()
    },
    [base, world.materials, world.territories, reconcileAll, pushHistory, updateWorld, scheduleStats],
  )

  /** Conta as manchas pequenas do terreno, sem mexer em nada. */
  /** As contagens de limpeza rodam num worker, sobre copias das camadas. */
  const scanner = useMemo(() => createScanner(), [])
  useEffect(() => () => scanner.dispose(), [scanner])
  const countSpecks = useCallback(
    (maxSize: number) =>
      scanner.run<SpeckReport>({
        kind: 'specks',
        terrain: base.terrain.slice(),
        width: base.width,
        height: base.height,
        maxSize,
      }),
    [base, scanner],
  )

  /** Some com as manchas pequenas: cada uma vira o material que a cerca. */
  const cleanSpecks = useCallback(
    (maxSize: number) => {
      const journal = new Journal()
      const report = terrainSpecks(base.terrain, base.width, base.height, maxSize, { journal })
      if (!report.rect) return report
      // A ilhota que vira mar leva junto a tinta de pais que estava nela.
      const parts = [{ journal, layer: 'terrain' as PaintLayer }, ...reconcileAll(world.territories)]
      pushHistory(parts)
      setDirty(true)
      setTerrainVersion((v) => v + 1)
      mapRef.current?.repaint(null, true)
      scheduleStats()
      return report
    },
    [base, world.territories, reconcileAll, pushHistory, scheduleStats],
  )

  /** Fiapos de chao sem dono colados num territorio, ate este tamanho. */
  const sliverArgs = useCallback(() => {
    const bits = new Map(
      world.territories.map((t) => [t.slot, PHASE_BIT[TERRITORY_PHASE[t.kind]]]),
    )
    return (slot: number) => bits.get(slot) ?? 0
  }, [world.territories])

  /**
   * Clique no mapa: seleciona e, sendo pais ou bioma, leva a vista ate ele --
   * centralizado, com o zoom do tamanho dele. Clicar no mar so desmarca.
   */
  const selectOnMap = useCallback(
    (next: Selection) => {
      setSelection(next)
      if (next?.kind === 'territory' || next?.kind === 'biome') {
        const stats = (next.kind === 'territory' ? territoryStats : biomeStats).get(next.slot)
        if (stats) mapRef.current?.frame(stats, next)
      }
      if (next?.kind === 'region') {
        const stats = regionInfo[next.level].stats.get(next.slot)
        if (stats) mapRef.current?.frame(stats)
      }
    },
    [territoryStats, biomeStats, regionInfo],
  )

  const countSlivers = useCallback(() => {
    const bitOf = sliverArgs()
    const slotBit = new Uint8Array(65536)
    for (const t of world.territories) slotBit[t.slot] = bitOf(t.slot)
    return scanner.run<SliverReport>({
      kind: 'slivers',
      terrain: base.terrain.slice(),
      territory: layers.territory.slice(),
      phaseBit: base.phaseBit.slice(),
      slotBit,
      width: base.width,
      height: base.height,
      maxSize: SLIVER_MAX,
    })
  }, [layers, base, sliverArgs, world.territories, scanner])

  /** Cada fiapo vira o territorio mais perto; um passo so no desfazer. */
  const fillSlivers = useCallback(() => {
    const journal = new Journal()
    const report = territorySlivers(layers.territory, base, SLIVER_MAX, sliverArgs(), { journal })
    if (journal.size === 0) return report
    pushHistory([{ journal, layer: 'territory' }])
    setDirty(true)
    mapRef.current?.repaint(report.rect)
    scheduleStats()
    scheduleDraft(world)
    return report
  }, [layers, base, sliverArgs, pushHistory, scheduleStats, scheduleDraft, world])

  /* --------------------------------------------------------------- pontos */
  const placePoi = useCallback(
    (x: number, y: number) => {
      if (!placingPoi) return
      updateWorld((w) => {
        const label = POI_TYPES[placingPoi].label
        const poi: Poi = {
          id: newId(),
          name: label + ' ' + (w.pois.filter((p) => p.type === placingPoi).length + 1),
          type: placingPoi,
          x,
          y,
        }
        setSelection({ kind: 'poi', id: poi.id })
        return { ...w, pois: [...w.pois, poi] }
      })
    },
    [placingPoi, updateWorld],
  )

  const updatePoi = useCallback(
    (id: string, patch: Partial<Poi>) => {
      updateWorld((w) => ({
        ...w,
        pois: w.pois.map((p) => (p.id === id ? { ...p, ...patch } : p)),
      }))
    },
    [updateWorld],
  )

  const movePoi = useCallback((id: string, x: number, y: number) => {
    setDirty(true)
    setWorld((w) => ({
      ...w,
      pois: w.pois.map((p) => (p.id === id ? { ...p, x, y } : p)),
    }))
  }, [])

  /** Armar um ponto com os marcadores escondidos deixaria o clique invisivel. */
  const armPoi = useCallback((type: PoiType | null) => {
    setPlacingPoi(type)
    if (type) setShowPois(true)
  }, [])

  const deletePoi = useCallback(
    (id: string) => {
      updateWorld((w) => ({ ...w, pois: w.pois.filter((p) => p.id !== id) }))
      setSelection(null)
    },
    [updateWorld],
  )

  /* -------------------------------------------------------------- regioes */
  /** Mostra a visao Regioes no nivel dado (pintar uma regiao leva para la). */
  const showRegionLevel = useCallback((level: RegionLevel) => {
    setView((v) => (v.mode === 'regioes' && v.regionLevel === level ? v : { ...v, mode: 'regioes', regionLevel: level }))
  }, [])

  const createRegion = useCallback(
    (level: RegionLevel) => {
      updateWorld((w) => {
        const regions = w.regions ?? []
        const same = regions.filter((r) => r.level === level)
        const slot = same.reduce((m, r) => Math.max(m, r.slot), 0) + 1
        const colors = REGION_COLORS[level]
        const region: Region = {
          id: newId(),
          slot,
          level,
          name: REGION_LEVEL_INFO[level].novo,
          color: colors[same.length % colors.length]!,
        }
        setSelection({ kind: 'region', level, slot })
        setActivePaint({ layer: level, slot })
        setErasing(false)
        // O balde pega o pais inteiro: e o jeito mais comum de montar uma regiao.
        setTool('bucket')
        return { ...w, regions: [...regions, region] }
      })
      showRegionLevel(level)
      setPaletteVersion((v) => v + 1)
    },
    [updateWorld, showRegionLevel],
  )

  const updateRegion = useCallback(
    (level: RegionLevel, slot: number, patch: Partial<Region>) => {
      updateWorld((w) => ({
        ...w,
        regions: (w.regions ?? []).map((r) => (r.level === level && r.slot === slot ? { ...r, ...patch } : r)),
      }))
      if (patch.color) setPaletteVersion((v) => v + 1)
    },
    [updateWorld],
  )

  /** Excluir apaga tambem a tinta, como num pais. */
  const deleteRegion = useCallback(
    (level: RegionLevel, slot: number) => {
      const journal = new Journal()
      const dirtyRect = clearSlot(regionLayers[level], base.width, slot, journal)
      pushHistory([{ journal, layer: level }])
      updateWorld((w) => ({
        ...w,
        regions: (w.regions ?? []).filter((r) => !(r.level === level && r.slot === slot)),
      }))
      setSelection(null)
      setActivePaint((p) => (p.layer === level && p.slot === slot ? { ...p, slot: 0 } : p))
      if (dirtyRect) mapRef.current?.repaint(dirtyRect)
      refreshRegions([level])
      setPaletteVersion((v) => v + 1)
    },
    [regionLayers, base.width, pushHistory, updateWorld, refreshRegions],
  )

  /** Area em comum entre regioes e outro nivel (ou os paises), uma vez por versao da pintura. */
  const regionOverlap = useMemo(() => {
    const cache = new Map<string, Map<number, Map<number, number>>>()
    return (level: RegionLevel, other: RegionLevel | 'territory') => {
      const key = level + ':' + other
      let hit = cache.get(key)
      if (!hit) {
        const b = other === 'territory' ? layers.territory : regionLayers[other]
        hit = slotOverlap(regionLayers[level], b, base.width, base.height, rowArea)
        cache.set(key, hit)
      }
      return hit
    }
    // regionInfo e layerVersion entram de proposito: as camadas mudam no lugar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionInfo, layerVersion, layers, regionLayers, base, rowArea])

  const regionAt = useCallback(
    (level: RegionLevel, x: number, y: number) => {
      const px = Math.floor(x)
      const py = Math.floor(y)
      if (px < 0 || py < 0 || px >= base.width || py >= base.height) return 0
      return regionLayers[level][py * base.width + px]!
    },
    [regionLayers, base],
  )

  const regionStats = useMemo(
    () => Object.fromEntries(REGION_LEVELS.map((l) => [l, regionInfo[l].stats])) as Record<RegionLevel, Map<number, SlotStats>>,
    [regionInfo],
  )

  /* ------------------------------------------------------------- estradas */
  const roadKm = useCallback(
    (road: Road) => roadLengthKm(road.points, base.width, base.height, meta.radiusKm),
    [base, meta.radiusKm],
  )
  const roadSlots = useCallback(
    (road: Road) => slotsAlong(road.points, layers.territory, base.width, base.height),
    // layerVersion: a pintura muda no lugar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layers, base, layerVersion],
  )
  const roadPois = useCallback(
    (road: Road) => poisAlong(road.points, world.pois, ROAD_POI_TOL, base.width),
    [world.pois, base.width],
  )

  const createRoad = useCallback(
    (points: RoadPoint[]) => {
      if (points.length < 2) return
      const id = newId()
      updateWorld((w) => {
        const roads = w.roads ?? []
        return { ...w, roads: [...roads, { id, name: 'Estrada ' + (roads.length + 1), points }] }
      })
      pushWorldStep((w) => ({ ...w, roads: (w.roads ?? []).filter((r) => r.id !== id) }))
      setSelection({ kind: 'road', id })
    },
    [updateWorld, pushWorldStep],
  )

  const updateRoad = useCallback(
    (id: string, patch: Partial<Road>) => {
      updateWorld((w) => ({ ...w, roads: (w.roads ?? []).map((r) => (r.id === id ? { ...r, ...patch } : r)) }))
    },
    [updateWorld],
  )

  /** Mexer no tracado (arrastar ou criar vertice): um passo do desfazer. */
  const setRoadPoints = useCallback(
    (id: string, points: RoadPoint[]) => {
      const before = (world.roads ?? []).find((r) => r.id === id)?.points
      if (!before) return
      updateRoad(id, { points })
      pushWorldStep((w) => ({ ...w, roads: (w.roads ?? []).map((r) => (r.id === id ? { ...r, points: before } : r)) }))
    },
    [world.roads, updateRoad, pushWorldStep],
  )

  /** Corta a estrada no ponto clicado: dois trechos, cada um com a sua ficha. */
  const cutRoad = useCallback(
    (id: string, x: number, y: number) => {
      const road = (world.roads ?? []).find((r) => r.id === id)
      if (!road) return
      const hit = nearestOnRoad(road.points, x, y, base.width)
      const parts = hit && splitRoad(road, hit, newId())
      if (!parts) {
        setStatus('Na ponta da estrada não há o que cortar')
        return
      }
      const [first, second] = parts
      updateWorld((w) => {
        const roads = w.roads ?? []
        const at = roads.findIndex((r) => r.id === id)
        return { ...w, roads: [...roads.slice(0, at), first, second, ...roads.slice(at + 1)] }
      })
      pushWorldStep((w) => ({
        ...w,
        roads: (w.roads ?? []).filter((r) => r.id !== second.id).map((r) => (r.id === id ? road : r)),
      }))
      setSelection({ kind: 'road', id: second.id })
      setStatus('Estrada cortada: ' + first.name + ' e ' + second.name)
    },
    [world.roads, base.width, updateWorld, pushWorldStep],
  )

  const deleteRoad = useCallback(
    (id: string) => {
      const roads = world.roads ?? []
      const at = roads.findIndex((r) => r.id === id)
      const road = roads[at]
      if (!road) return
      updateWorld((w) => ({ ...w, roads: (w.roads ?? []).filter((r) => r.id !== id) }))
      pushWorldStep((w) => {
        const list = [...(w.roads ?? [])]
        list.splice(Math.min(at, list.length), 0, road)
        return { ...w, roads: list }
      })
      setSelection(null)
    },
    [world.roads, updateWorld, pushWorldStep],
  )

  /* ---------------------------------------------------------- persistencia */
  const encodeAll = useCallback(
    () =>
      Promise.all([
        encodeLayer(base.terrain, base.width, base.height),
        encodeLayer(layers.territory, base.width, base.height),
        encodeLayer(layers.biome, base.width, base.height),
      ]),
    [base, layers],
  )

  const save = useCallback(
    async (overwrite = false) => {
      setBusy(true)
      try {
        // A hidrografia roda aqui, e nao a cada pincelada: agua nova vira
        // lago ou rio, e os mares ganham tipo e nome, antes de gravar.
        const hydro = hydroAuto ? runHydro('save') : null
        const territories = hydro?.territories ?? world.territories
        if (hydro) recomputeStats(true)
        const [terrain, territory, biome] = await encodeAll()
        const withRelief = world.relief != null
        const relief = withRelief ? await encodeLayer(layers.relief, base.width, base.height) : null
        const elevationBlob = withRelief ? await elevationPng.current : null
        const regionBlobs = await encodeRegions()
        const thumbnail = await makeThumbnail(world.materials)
        // Sobrescrever de proposito: pergunta a revisao atual e manda ela.
        const expectedRevision = overwrite
          ? (await api.getBody(meta.id)).revision
          : meta.revision
        const saved = await api.saveDocument(
          meta.id,
          {
            expectedRevision,
            name: world.name.trim() || 'Sem nome',
            materials: world.materials,
            territories,
            biomes: world.biomes,
            pois: world.pois,
            regions: world.regions ?? [],
            roads: world.roads ?? [],
            ...(withRelief ? { relief: world.relief } : {}),
          },
          { terrain, territory, biome, thumbnail, relief, elevation: elevationBlob, regions: regionBlobs },
        )
        // Um rascunho agendado antes do Salvar nao pode ser gravado depois
        // dele: voltaria na proxima abertura como pendencia velha.
        if (draftTimer.current) {
          clearTimeout(draftTimer.current)
          draftTimer.current = null
        }
        setMeta(saved)
        setDirty(false)
        setConflict(false)
        // A altitude foi junto: a proxima gravacao so a manda de novo se mudar.
        if (elevationBlob) elevationPng.current = null
        await clearDraft(meta.id)
        const n = hydro?.created ?? 0
        setStatus(n ? 'Salvo · ' + (n === 1 ? '1 água catalogada' : n + ' águas catalogadas') : 'Salvo')
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          setConflict(true)
          setStatus(null)
        } else {
          setStatus('Não consegui salvar: ' + (err as Error).message)
        }
      } finally {
        setBusy(false)
      }
    },
    [
      encodeAll,
      meta.id,
      meta.revision,
      world,
      makeThumbnail,
      hydroAuto,
      runHydro,
      recomputeStats,
      layers,
      base,
      encodeRegions,
    ],
  )

  const exportAll = useCallback(async () => {
    setBusy(true)
    try {
      const [terrain, territory, biome] = await encodeAll()
      const prefix = slug(world.name) + '-'
      downloadBlob(
        new Blob([JSON.stringify(world, null, 2)], { type: 'application/json' }),
        prefix + 'world.json',
      )
      downloadBlob(terrain, prefix + 'terrain.png')
      downloadBlob(territory, prefix + 'territory.png')
      downloadBlob(biome, prefix + 'biome.png')
      setStatus('Exportado: world.json + as três camadas')
    } finally {
      setBusy(false)
    }
  }, [world, encodeAll])

  const importWorld = useCallback(
    async (file: File) => {
      try {
        const parsed = normalizeWorld(JSON.parse(await file.text()), world.materials)
        setWorld(parsed)
        touch(parsed)
        setSelection(null)
        setPaletteVersion((v) => v + 1)
        setStatus('Importado: ' + file.name + ' (as camadas pintadas não mudaram)')
      } catch {
        setStatus('Arquivo inválido')
      }
    },
    [world.materials, touch],
  )

  /* -------------------------------------------------------------- relevo */
  const reliefSettings: ReliefSettings = useMemo(
    () => world.relief ?? { ...DEFAULT_RELIEF, seed: 1 },
    [world.relief],
  )

  const exitRelief = useCallback(() => {
    setReliefMode(false)
    setErasing(false)
    const before = beforeRelief.current
    beforeRelief.current = null
    setActivePaint(before?.paint ?? { layer: 'territory', slot: 0 })
    if (before) setTool(before.tool)
  }, [])

  /**
   * Roda o gerador no worker. Com `reuse`, a altitude que ja existe fica e so
   * o clima e a sugestao sao refeitos (o clima nao e guardado). Devolve os
   * segundos que levou, ou null se nao terminou (outro pedido passou na frente).
   */
  const runRelief = useCallback(
    async (settings: ReliefSettings, reuse: boolean): Promise<number | null> => {
      const W = base.width
      const H = base.height
      const ground = new Uint8Array(W * H)
      const terrain = base.terrain
      const bits = base.phaseBit
      for (let i = 0; i < ground.length; i++) {
        const bit = bits[terrain[i]]
        ground[i] = bit === PHASE_BIT.solid ? GROUND_LAND : bit === PHASE_BIT.liquid ? GROUND_WATER : 0
      }
      const elevation = reuse ? elevationRef.current : null
      const req: ReliefRequest = {
        width: W,
        height: H,
        radiusKm: meta.radiusKm,
        axialTilt: meta.axialTilt,
        retrograde: meta.retrograde,
        ground,
        marks: layers.relief.slice(),
        territory: layers.territory.slice(),
        settings,
        ...(elevation ? { elevation: elevation.slice() } : {}),
      }
      setReliefProgress(reuse ? 'Calculando o clima' : 'Começando')
      const started = performance.now()
      const result = await reliefRunner.run(req, setReliefProgress)
      setReliefProgress(null)
      if (!result) return null
      elevationRef.current = result.elevation
      shadeRef.current = result.shade
      // O PNG da altitude (para o rascunho e o Salvar) sai do worker depois.
      if (!reuse) elevationPng.current = reliefRunner.encode(result.elevation.slice(), W, H)
      setClimate(new ClimateGrid(result.climate, result.elevation))
      setSuggestion({ pixels: result.suggestion, ...result.regions })
      setReliefVersion((v) => v + 1)
      const secs = (performance.now() - started) / 1000
      console.info('[relevo]', result.timings, secs.toFixed(2) + ' s')
      return secs
    },
    [base, meta.radiusKm, meta.axialTilt, meta.retrograde, layers, reliefRunner],
  )

  const generateRelief = useCallback(
    async (reseed: boolean) => {
      const settings = reseed ? { ...reliefSettings, seed: randomSeed() } : reliefSettings
      const secs = await runRelief(settings, false)
      if (secs === null) return
      setReliefStale(false)
      setReliefView((v) => (v === 'marcas' ? 'altitude' : v))
      // Grava as configuracoes e marca o mapa como alterado (a altitude e nova).
      updateWorld((w) => ({ ...w, relief: settings }))
      setStatus('Relevo gerado em ' + secs.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' s')
    },
    [reliefSettings, runRelief, updateWorld],
  )

  const toggleRelief = useCallback(() => {
    if (!editing) return
    if (reliefMode) {
      exitRelief()
      return
    }
    beforeRelief.current = { paint: activePaint, tool }
    // As configuracoes nascem aqui, sem marcar o mapa como alterado: so a
    // primeira marca (ou geracao) e que muda alguma coisa.
    const settings = world.relief ?? { ...DEFAULT_RELIEF, seed: randomSeed() }
    if (!world.relief) setWorld((w) => (w.relief ? w : { ...w, relief: settings }))
    setReliefMode(true)
    setActivePaint({ layer: 'relief', slot: 0 })
    setErasing(false)
    setSelection(null)
    setPlacingPoi(null)
    if (elevationRef.current && !climate && reliefProgress === null) void runRelief(settings, true)
  }, [editing, reliefMode, exitRelief, activePaint, tool, world.relief, climate, reliefProgress, runRelief])

  useEffect(() => {
    if (!editing && reliefMode) exitRelief()
  }, [editing, reliefMode, exitRelief])

  const armRelief = useCallback((code: number) => {
    setActivePaint({ layer: 'relief', slot: code })
    setErasing(false)
    if (code) {
      setTool((t) => (t === 'move' || t === 'select' || t === 'cut' ? 'lasso' : t))
      setReliefView('marcas')
    }
  }, [])

  const updateReliefSettings = useCallback(
    (patch: Partial<ReliefSettings>) => {
      updateWorld((w) => ({ ...w, relief: { ...(w.relief ?? reliefSettings), ...patch } }))
      if (elevationRef.current) setReliefStale(true)
    },
    [updateWorld, reliefSettings],
  )

  /** Aplicar a sugestao: um passo so no desfazer, com a lista de biomas junto. */
  const applyBiomes = useCallback(() => {
    if (!suggestion) return
    const before = world.biomes
    const result = applySuggestion(
      layers.biome,
      suggestion.pixels,
      base.width,
      base.height,
      before,
      newId,
      Math.random,
      layers.territory,
    )
    setWorld((w) => ({ ...w, biomes: result.biomes }))
    touch({ ...world, biomes: result.biomes })
    const part = { journal: result.journal, layer: 'biome' as PaintLayer }
    pushHistory([part])
    const step = history.current[history.current.length - 1]
    if (step && step.includes(part)) {
      const added = new Set(result.added.map((b) => b.slot))
      const removed = result.removed
      worldUndo.current.set(step, (w) => ({
        ...w,
        biomes: [...w.biomes.filter((b) => !added.has(b.slot)), ...removed],
      }))
    }
    setSelection(null)
    setPaletteVersion((v) => v + 1)
    mapRef.current?.repaint(null, false)
    scheduleStats()
    setView((v) => (v.mode === 'politica' ? { ...v, mode: 'mista' } : v))
    setStatus(
      result.added.length +
        ' áreas de bioma aplicadas' +
        (result.removed.length ? ' (' + result.removed.length + ' automáticas de antes sairam)' : ''),
    )
  }, [suggestion, world, layers, base, touch, pushHistory, scheduleStats])

  // O desenho do modo por cima do mapa. Refeito inteiro ao trocar de vista ou
  // de dados; a pincelada repinta so o pedaco dela (MapView chama paint).
  const kmPerPixel = (Math.PI * meta.radiusKm) / base.height
  const reliefSources = useRef<ReliefSources | null>(null)
  reliefSources.current = {
    base,
    relief: layers.relief,
    elevation: elevationRef.current,
    climate,
    suggestion: suggestion?.pixels ?? null,
    shade: shadeRef.current,
  }
  /** O que vai por cima do mapa: a vista do modo Relevo, ou so a sombra do relevo. */
  const hasElevation = elevationRef.current !== null
  const overlayView: ReliefView | null = reliefMode
    ? reliefView
    : view.reliefShade && hasElevation && !globe
      ? 'sombra'
      : null
  const overlay = useMemo(() => {
    if (!overlayView) return null
    if (!reliefCanvas.current) reliefCanvas.current = createReliefCanvas(base.width, base.height)
    const target = reliefCanvas.current
    if (!target) return null
    return reliefOverlay(target, () => reliefSources.current!, overlayView, kmPerPixel)
    // reliefVersion entra de proposito: os dados mudam no lugar (refs).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlayView, reliefVersion, kmPerPixel, base, climate, suggestion])
  // Vista nova ou dados novos: o desenho inteiro e refeito em faixas.
  useEffect(() => {
    const target = reliefCanvas.current
    if (!overlay || !target || !overlayView) return
    return paintProgressive(target, () => reliefSources.current!, overlayView, kmPerPixel, () =>
      mapRef.current?.refresh(),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlay])

  // O clima nao e guardado: com altitude, ele e calculado no worker assim que
  // o corpo abre (~2 s, sem travar a tela), para o hover e a ficha do ponto
  // mostrarem temperatura e chuva em qualquer modo. Uma tentativa por
  // abertura; gerar o relevo de novo refaz o clima por conta propria.
  const climateAsked = useRef(false)
  useEffect(() => {
    if (loading || climate || climateAsked.current || reliefProgress !== null || !elevationRef.current) return
    climateAsked.current = true
    void runRelief(reliefSettings, true)
  }, [loading, climate, reliefProgress, runRelief, reliefSettings])
  const placeClimate = useMemo(() => {
    if (!hasElevation) return null
    return (x: number, y: number): string | null => {
      if (!climate) return null
      const px = Math.min(base.width - 1, Math.max(0, Math.floor(x)))
      const py = Math.min(base.height - 1, Math.max(0, Math.floor(y)))
      return describePlace(climate, px, py, reliefInfoOf(layers.relief[py * base.width + px])?.label ?? null)
    }
  }, [hasElevation, climate, base, layers])

  /**
   * Altitude e clima do pixel: "1.032 m · 19 °C · 510 mm/ano · sotavento".
   * Sem clima ainda (calculando), so a altitude; sem relevo gerado, nada.
   */
  const climateHover = useCallback(
    (x: number, y: number): string | null => {
      if (climate) return describeClimate(climate, x, y)
      const elevation = elevationRef.current
      if (!elevation) return null
      const h = elevation[y * base.width + x] - ELEVATION_OFFSET
      return h >= 0
        ? Math.round(h).toLocaleString('pt-BR') + ' m'
        : Math.round(-h).toLocaleString('pt-BR') + ' m de fundo'
    },
    [base.width, climate],
  )

  /** A leitura do hover no modo Relevo: marca, altitude, clima e bioma sugerido. */
  const reliefHover = useCallback(
    (x: number, y: number): string | null => {
      const i = y * base.width + x
      const parts: string[] = []
      const mark = reliefInfoOf(layers.relief[i])
      if (mark) parts.push(mark.label)
      const here = climateHover(x, y)
      if (here) parts.push(here)
      const s = suggestion?.pixels[i] ?? 0
      if (s) parts.push(BIOMES[SUGGESTED_TYPES[s - 1]].label)
      return parts.length ? parts.join(' · ') : null
    },
    [base.width, layers, climateHover, suggestion],
  )

  /** A leitura do hover no globo: o mesmo que o mapa plano mostra. */
  const globeHover = useCallback(
    (x: number, y: number): string | null => {
      if (reliefMode) return reliefHover(x, y)
      const i = y * base.width + x
      const t = layers.territory[i] ? world.territories.find((e) => e.slot === layers.territory[i]) : undefined
      const b = layers.biome[i] ? world.biomes.find((e) => e.slot === layers.biome[i]) : undefined
      const here = climateHover(x, y) ?? world.materials.find((m) => m.code === base.terrain[i])?.name
      return [t?.name, b?.name, here].filter(Boolean).join(' · ') || null
    },
    [reliefMode, reliefHover, climateHover, base, layers, world],
  )

  /* ------------------------------------------------------------- teclado */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable) return
      if (settingsOpen || reprojectOpen) return
      // Com o recorte aberto, o teclado e so dele: trocar de ferramenta por
      // tras do modal deixaria o usuario pintando sem ver.
      if (isolated !== null) {
        if (event.key === 'Escape') setIsolated(null)
        return
      }
      if (globe && event.key === 'Escape') {
        setGlobe(false)
        return
      }
      if (event.key === 'Escape') {
        if (placingPoi) setPlacingPoi(null)
        else setSelection(null)
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        if (dirty && !busy) void save()
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        if (editing && event.key.toLowerCase() === 'z') {
          event.preventDefault()
          undo()
        }
        return
      }
      // Trocar a visao vale nos dois modos; o resto e de quem esta editando.
      if (event.key === '1') setView((v) => ({ ...v, mode: 'biomas' }))
      if (event.key === '2') setView((v) => ({ ...v, mode: 'politica' }))
      if (event.key === '3') setView((v) => ({ ...v, mode: 'mista' }))
      if (event.key === '4') setView((v) => ({ ...v, mode: 'regioes' }))
      if (!editing) return
      if (event.key === 't') setTool('road')
      if (event.key === 'g') setTool('bucket')
      if (event.key === 'l') setTool('lasso')
      if (event.key === 'c') setTool('cut')
      if (event.key === 'b') setTool('brush')
      if (event.key === 'v') setTool('select')
      if (event.key === 'm') setTool('move')
      // Do 1 desce para o traco fino (0,5); dele sobe de volta para 1.
      if (event.key === '[') setBrushSize((s) => (s <= 1 ? BRUSH_MIN : Math.max(1, Math.round(s / 1.25))))
      if (event.key === ']') setBrushSize((s) => (s < 1 ? 1 : Math.min(BRUSH_MAX, Math.round(s * 1.25) + 1)))
      if (event.key === 'e') setErasing((v) => !v)
      if (event.key === 'p') setProtect((v) => !v)
      if (event.key === 'r') toggleRelief()
      if (event.key === 'Delete' && selection?.kind === 'poi') deletePoi(selection.id)
      if (event.key === 'Delete' && selection?.kind === 'road') deleteRoad(selection.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    placingPoi,
    undo,
    selection,
    deletePoi,
    deleteRoad,
    isolated,
    globe,
    editing,
    settingsOpen,
    reprojectOpen,
    dirty,
    busy,
    save,
    toggleRelief,
  ])

  /* -------------------------------------------------------------- paleta */
  /** O globo e o recorte nao desenham regioes: na visao Regioes, mostram a politica. */
  const globeMode = view.mode === 'regioes' ? 'politica' : view.mode

  /**
   * A textura do globo, montada na hora com a mesma receita do mapa. Com
   * `borders` falso, sai sem fronteiras nem linha de costa: na esfera, esses
   * tracos de 1px viram serrilhado.
   */
  /**
   * A pele do globo: so cores (chao, paises, biomas), sem linha nenhuma --
   * costa e fronteiras vao por cima em vetor (ver makeGlobeLines). Sai do
   * desenho vetorial, ampliado ate ~16 Mpx, para a borda entre as cores ficar
   * lisa mesmo de perto.
   */
  const makeGlobeTexture = useCallback(() => {
    const k = Math.min(2, Math.sqrt(GLOBE_TEXTURE_PIXELS / (base.width * base.height)))
    const scale = Math.max(1, k)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(base.width * scale)
    canvas.height = Math.round(base.height * scale)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    const scene = mapRef.current?.scene()
    const flat = { mode: globeMode, showBorders: false, coastLine: false }
    if (scene) {
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.scale(scale, scale)
      drawScene(ctx, scene, { base, materials: world.materials, view: flat, scale, selection: null })
      return { canvas, vector: true }
    }
    // Contornos ainda sendo tracados: o raster serve por enquanto.
    const raw = document.createElement('canvas')
    raw.width = base.width
    raw.height = base.height
    const rawCtx = raw.getContext('2d')
    if (!rawCtx) return null
    paintComposite(
      rawCtx,
      base,
      layers.territory,
      layers.biome,
      palette,
      flat,
      rectOf(0, 0, base.width - 1, base.height - 1),
    )
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(raw, 0, 0, canvas.width, canvas.height)
    return { canvas, vector: false }
  }, [base, layers, palette, globeMode, world.materials])

  /**
   * A pele do globo em edicao: o mesmo composto do mapa, sem linhas (elas vao
   * por cima em vetor), escrito direto no buffer da textura.
   */
  const composeGlobeRaster = useCallback(
    (out: Uint8ClampedArray, rect: Rect | null) => {
      composeIntoTexture(
        out,
        base,
        layers.territory,
        layers.biome,
        palette,
        { mode: globeMode, showBorders: false, coastLine: false },
        rect ?? rectOf(0, 0, base.width - 1, base.height - 1),
      )
    },
    [base, layers, palette, globeMode],
  )

  /** Costa e fronteiras em vetor, para o globo projetar a cada quadro. */
  const makeGlobeLines = useCallback((): GlobeLines | null => {
    const scene = mapRef.current?.scene()
    if (!scene) return null
    return {
      coast: scene.solid?.loops ?? [],
      borders:
        view.mode === 'biomas'
          ? []
          : scene.territories
              .filter(({ entity }) => hasBorder(entity))
              .map(({ entity, shape }) => ({
                loops: shape.loops,
                color: borderStroke(entity),
              })),
    }
  }, [view.mode])

  /** Onde a tinta pode pegar, pelo que esta armado. */
  const stencil: Stencil = useMemo(() => {
    if (activePaint.layer === 'terrain') return null
    // Regiao a mao livre so em terra; a agua entra pelo balde (o mar inteiro).
    if (activePaint.layer === 'biome' || isRegionLayer(activePaint.layer)) return PHASE_BIT.solid
    if (activePaint.layer === 'relief') {
      // Marca de terra so pega no chao; de mar, so na agua. Apagar, nas duas.
      const info = reliefInfoOf(activePaint.slot)
      if (erasing || !info) return PHASE_BIT.solid | PHASE_BIT.liquid
      return info.phase === 'liquid' ? PHASE_BIT.liquid : PHASE_BIT.solid
    }
    const entity = world.territories.find((t) => t.slot === activePaint.slot)
    return entity ? PHASE_BIT[TERRITORY_PHASE[entity.kind]] : PHASE_BIT.solid
  }, [activePaint, world.territories, erasing])

  const reliefInfo = activePaint.layer === 'relief' ? reliefInfoOf(activePaint.slot) : null
  const activeEntity =
    activePaint.layer === 'territory'
      ? world.territories.find((t) => t.slot === activePaint.slot)
      : activePaint.layer === 'biome'
        ? world.biomes.find((b) => b.slot === activePaint.slot)
        : activePaint.layer === 'terrain'
          ? world.materials.find((m) => m.code === activePaint.slot)
          : isRegionLayer(activePaint.layer)
            ? (world.regions ?? []).find((r) => r.level === activePaint.layer && r.slot === activePaint.slot)
            : undefined
  const activeLabel = reliefInfo ? reliefInfo.label : (activeEntity?.name ?? null)
  const activeColor = reliefInfo
    ? reliefInfo.color
    : activeEntity
      ? 'color' in activeEntity
        ? activeEntity.color
        : BIOMES[activeEntity.type].color
      : null

  /** O que a previa de um ponto no mapa precisa (a mesma das mencoes da ficha). */
  const mentionEnv: MentionEnv = useMemo(
    () => ({ world, territoryStats, biomeStats, poiOwners, biomeOverlap, placeClimate, regionStats, roadKm }),
    [world, territoryStats, biomeStats, poiOwners, biomeOverlap, placeClimate, regionStats, roadKm],
  )

  // O recorte so existe se o territorio ja tem tinta no mapa: sem pixels nao
  // ha o que mostrar, e a bbox nem seria medida.
  const isolatedEntity =
    isolated === null ? null : (world.territories.find((t) => t.slot === isolated) ?? null)
  const isolatedStats = isolated === null ? null : (territoryStats.get(isolated) ?? null)
  const isolatedPois =
    isolated === null ? [] : world.pois.filter((p) => poiOwners.get(p.id) === isolated)

  if (loading) return <Splash title="Carregando" message="Montando as camadas..." />

  return (
    <div className="app">
      <Toolbar
        worldName={world.name}
        parent={parent}
        onOpenSettings={() => setSettingsOpen(true)}
        canErase={activePaint.layer !== 'terrain'}
        activeLabel={activeLabel}
        activeColor={activeColor}
        view={view}
        onView={setView}
        showLabels={showLabels}
        onToggleLabels={() => setShowLabels((v) => !v)}
        showGuides={showGuides}
        onToggleGuides={() => setShowGuides((v) => !v)}
        canShadeRelief={hasElevation}
        showPois={showPois}
        onTogglePois={() => setShowPois((v) => !v)}
        visiblePoiTypes={visiblePoiTypes}
        onTogglePoiType={togglePoiType}
        onSetPoiTypes={(types) => setVisiblePoiTypes(new Set(types))}
        erasing={erasing}
        onToggleErasing={() => setErasing((v) => !v)}
        globe={globe}
        onToggleGlobe={() => setGlobe((v) => !v)}
        editing={editing}
        onToggleEditing={() => setEditing((v) => !v)}
        relief={reliefMode}
        onToggleRelief={toggleRelief}
        dirty={dirty}
        status={status}
        busy={busy}
        canUndo={historyDepth > 0}
        onUndo={undo}
        onSave={() => void save()}
        onExport={() => void exportAll()}
        onImport={(file) => void importWorld(file)}
        onFit={() => mapRef.current?.fit()}
      />

      {conflict && (
        <div className="banner banner--warn">
          <span>
            Este mapa foi salvo em outro lugar depois que você o abriu. Salvar daqui
            sobrescreve a outra versão.
          </span>
          <button className="chip" disabled={busy} onClick={() => void save(true)}>
            Sobrescrever com o meu
          </button>
          <button
            className="chip"
            disabled={busy}
            onClick={async () => {
              if (!confirm('Descartar as suas alterações e abrir a versão do servidor?')) return
              await clearDraft(meta.id)
              onReload()
            }}
          >
            Descartar o meu e recarregar
          </button>
        </div>
      )}

      <div className="workspace">
        <MapView
          ref={mapRef}
          base={base}
          territory={layers.territory}
          biome={layers.biome}
          world={world}
          materials={world.materials}
          palette={palette}
          paletteVersion={paletteVersion}
          layerVersion={layerVersion}
          layerDirty={layerDirty}
          terrainVersion={terrainVersion}
          view={view}
          // Visualizando: arrastar navega e o clique abre a ficha.
          tool={editing ? tool : 'select'}
          paintLayer={activePaint.layer}
          activeSlot={activePaint.slot}
          allowed={stencil}
          cutMode={cutMode}
          brushSize={brushSize}
          protect={protect}
          erasing={erasing}
          selection={selection}
          territoryStats={territoryStats}
          detailWater={detailWaterMap}
          onSelect={selectOnMap}
          onStrokeEnd={onStrokeEnd}
          placingPoi={placingPoi}
          onPlacePoi={placePoi}
          onMovePoi={movePoi}
          canMovePoi={editing}
          visiblePoiTypes={visiblePoiTypes}
          showPois={showPois}
          showLabels={showLabels}
          showGuides={showGuides}
          relief={layers.relief}
          overlay={overlay}
          hoverInfo={reliefMode ? reliefHover : undefined}
          hoverClimate={climateHover}
          mentionEnv={mentionEnv}
          regionLayers={regionLayers}
          regionInfo={regionInfo}
          regions={world.regions ?? []}
          roads={world.roads ?? []}
          onCreateRoad={createRoad}
          onRoadPoints={setRoadPoints}
          onCutRoad={cutRoad}
        />

        {globe && (
          <GlobeView
            body={meta}
            onOpenBody={(id) => {
              if (
                dirty &&
                !confirm(
                  'Há alterações não salvas neste mapa. O rascunho fica guardado no navegador, ' +
                    'mas o melhor é salvar antes. Ir mesmo assim?',
                )
              ) {
                return
              }
              // Chega direto no globo do vizinho: da para passear pelo sistema.
              navigate('/atlas/' + id, { state: { globe: true } })
            }}
            base={base}
            world={world}
            makeTexture={makeGlobeTexture}
            makeLines={makeGlobeLines}
            version={view.mode + view.showBorders + paletteVersion + ':' + layerVersion}
            pois={showPois ? world.pois.filter((p) => visiblePoiTypes.has(p.type)) : []}
            territoryStats={territoryStats}
            showLabels={showLabels}
            selectedSlot={selection?.kind === 'territory' ? selection.slot : null}
            selectedPoi={selection?.kind === 'poi' ? selection.id : null}
            // O painel fica a vista ao lado do globo: a ficha abre ali mesmo.
            onSelectPoi={(id) => setSelection({ kind: 'poi', id })}
            hoverInfo={globeHover}
            onClose={() => setGlobe(false)}
            editing={editing}
            tool={tool}
            cutMode={cutMode}
            brushSize={brushSize}
            // No terreno nao ha apagar: o pincel do globo so fica vermelho
            // quando a tinta de fato apaga.
            erasing={erasing && activePaint.layer !== 'terrain'}
            beginStroke={() => mapRef.current?.beginStroke() ?? null}
            subscribeRepaint={(listener) => mapRef.current?.onRepaint(listener) ?? (() => {})}
            composeRaster={composeGlobeRaster}
            rasterKey={view.mode + ':' + paletteVersion}
          />
        )}

        {/* As ferramentas so existem editando -- no mapa e no globo. */}
        {editing && (
          <ToolDock
            tool={tool}
            onTool={setTool}
            brushSize={brushSize}
            onBrushSize={setBrushSize}
            // Cortando sem nada armado, Preservar nao teria a quem preservar.
            protectLayer={
              activePaint.layer === 'terrain' ||
              activePaint.layer === 'relief' ||
              (tool === 'cut' && activePaint.slot === 0)
                ? null
                : isRegionLayer(activePaint.layer)
                  ? 'region'
                  : activePaint.layer
            }
            protect={protect}
            onProtect={setProtect}
            raised={globe}
            cutMode={cutMode}
            onCutMode={setCutMode}
            cutTarget={isRegionLayer(activePaint.layer) ? 'region' : (cutLayer(activePaint.layer) as 'territory' | 'biome' | 'relief')}
          />
        )}

        {reliefMode ? (
          <ReliefPanel
            settings={reliefSettings}
            onSettings={updateReliefSettings}
            armed={activePaint.layer === 'relief' ? activePaint.slot : 0}
            erasing={erasing}
            onArm={armRelief}
            view={reliefView}
            onView={setReliefView}
            hasElevation={elevationRef.current !== null}
            hasClimate={climate !== null}
            stale={reliefStale}
            progress={reliefProgress}
            onGenerate={(reseed) => void generateRelief(reseed)}
            suggestion={suggestion ? { areas: suggestion.areas, types: suggestion.types } : null}
            onApplyBiomes={applyBiomes}
            autoBiomes={world.biomes.filter((b) => b.auto).length}
          />
        ) : (
        <Sidebar
          editing={editing}
          world={world}
          selection={selection}
          activePaint={activePaint}
          territoryStats={territoryStats}
          biomeStats={biomeStats}
          materialStats={materialStats}
          poiOwners={poiOwners}
          biomeOverlap={biomeOverlap}
          territoryNeighbors={territoryNeighbors}
          phaseTotals={phaseTotals}
          onSelect={setSelection}
          onCountSpecks={countSpecks}
          onCountSlivers={countSlivers}
          onFillSlivers={fillSlivers}
          onCleanSpecks={cleanSpecks}
          onPaintWith={(layer, slot) => {
            setActivePaint({ layer, slot })
            setErasing(false)
            // Regiao: o balde (pega o pais inteiro), na visao das regioes. O
            // resto volta da visao Regioes, onde a pintura de pais nao aparece.
            if (isRegionLayer(layer)) {
              setTool('bucket')
              showRegionLevel(layer)
              return
            }
            setView((v) => (v.mode === 'regioes' ? { ...v, mode: lastMode.current } : v))
            // Escolher o que pintar (pais, bioma, material) ja arma o laco.
            setTool('lasso')
          }}
          onFocus={(x, y, scale) => mapRef.current?.focusOn(x, y, scale)}
          onFrame={(stats, which) => mapRef.current?.frame(stats, which)}
          onCreateTerritory={createTerritory}
          onCreateBiome={createBiome}
          placeClimate={placeClimate}
          places={places}
          onUpdateTerritory={updateTerritory}
          hydroAuto={hydroAuto}
          onHydroAuto={setHydroAuto}
          onDetectHydro={detectHydro}
          hydroGuess={hydroGuess}
          onUpdateBiome={updateBiome}
          onDeleteTerritory={(slot) => deleteEntity('territory', slot)}
          onDeleteBiome={(slot) => deleteEntity('biome', slot)}
          onUpdatePoi={updatePoi}
          onDeletePoi={deletePoi}
          onIsolate={setIsolated}
          onCreateMaterial={createMaterial}
          onUpdateMaterial={updateMaterial}
          onDeleteMaterial={deleteMaterial}
          placingPoi={placingPoi}
          onPlacingPoi={armPoi}
          regionStats={regionStats}
          regionOverlap={regionOverlap}
          regionAt={regionAt}
          onCreateRegion={createRegion}
          onUpdateRegion={updateRegion}
          onDeleteRegion={deleteRegion}
          onDrawRoad={() => {
            setSelection(null)
            setTool('road')
          }}
          drawingRoad={editing && tool === 'road'}
          onUpdateRoad={updateRoad}
          onDeleteRoad={deleteRoad}
          roadKm={roadKm}
          roadSlots={roadSlots}
          roadPois={roadPois}
        />
        )}
      </div>

      {isolatedEntity && isolatedStats && (
        <IsolatedView
          base={base}
          territory={layers.territory}
          biome={layers.biome}
          view={view.mode === 'regioes' ? { ...view, mode: 'politica' } : view}
          materials={world.materials}
          ground={mapRef.current?.ground() ?? null}
          km2={isolatedStats.km2}
          entity={isolatedEntity}
          territories={world.territories}
          neighbors={territoryNeighbors.get(isolatedEntity.slot) ?? NO_NEIGHBORS}
          biomes={world.biomes}
          pois={isolatedPois}
          roads={world.roads ?? []}
          onClose={() => setIsolated(null)}
          onSelectPoi={(id) => {
            setIsolated(null)
            setSelection({ kind: 'poi', id })
          }}
        />
      )}

      {reprojectOpen && (
        <ReprojectDialog
          body={meta}
          materials={world.materials}
          source={mapRef.current?.texture() ?? null}
          dirty={dirty}
          onClose={() => setReprojectOpen(false)}
          onDone={async (doc, mode) => {
            setReprojectOpen(false)
            if (mode === 'copy') {
              navigate('/atlas/' + doc.id)
              return
            }
            // As camadas mudaram de tamanho: o rascunho antigo nao serve mais.
            await clearDraft(meta.id)
            setDirty(false)
            onReload()
          }}
        />
      )}

      {settingsOpen && (
        <BodySettingsDialog
          body={meta}
          phaseTotals={phaseTotals}
          onClose={() => setSettingsOpen(false)}
          onSaved={(next) => {
            setMeta((m) => ({ ...m, ...next, revision: m.revision }))
            setWorld((w) => ({ ...w, name: next.name }))
          }}
          onDeleted={async () => {
            await clearDraft(meta.id)
            setDirty(false)
            navigate('/atlas')
          }}
          onReproject={() => {
            setSettingsOpen(false)
            setReprojectOpen(true)
          }}
        />
      )}
    </div>
  )
}

export function Splash({
  title,
  message,
  back,
}: {
  title: string
  message: string
  back?: boolean
}) {
  return (
    <div className="splash">
      <div>
        <h1>{title}</h1>
        <p>{message}</p>
        {back && (
          <p>
            <a href="/atlas">Voltar ao atlas</a>
          </p>
        )}
      </div>
    </div>
  )
}
