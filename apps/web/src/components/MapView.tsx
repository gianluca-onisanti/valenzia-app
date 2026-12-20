import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { PHASE_BIT, REGION_LEVELS, TERRITORY_PHASE, type RegionLevel } from '@valenzia/shared'
import type {
  Material,
  PaintLayer,
  Poi,
  PoiType,
  Rect,
  Region,
  Road,
  CutMode,
  Selection,
  Tool,
  Viewport,
  World,
} from '../types'
import {
  Journal,
  bucketFill,
  closeSeams,
  hexToRgb,
  fillPolygon,
  fillSlot,
  padRect,
  paintComposite,
  paintTerrain,
  reconcileTerrain,
  rectOf,
  stampDisc,
  stampStroke,
  unionRect,
  type MapBase,
  type Palette,
  type Stencil,
  type ViewOptions,
} from '../lib/layers'
import { traceLayer } from '../lib/trace'
import { coastLoops, type CoastReply, type CoastRequest } from '../lib/coastWorker'
import { traceCrop, type LayerChange, type LayerDirty } from '../lib/incremental'
import {
  SELECT_DARKEN,
  drawLifted,
  drawScene,
  entityColor,
  strokePath,
  toShape,
  type Scene,
  type SceneEntry,
  type Shape,
} from '../lib/vectorPaint'
import { regionHintAlpha } from '../lib/regions'
import {
  insertVertex,
  nearestOnRoad,
  roadAlpha,
  snapToPoi,
  vertexAt,
  type RoadPoint,
} from '../lib/roads'
import type { RegionInfo } from '../pages/MapEditor'
import { POI_TIER_ZOOM, POI_TYPES, PoiMark, poiRank, poiTiersAt } from '../lib/poiTypes'
import { declutterPois, labelFont, layoutLabels, type PoiSide } from '../lib/labels'
import { useMentionHover, type MentionEnv } from './Mentions'
import { DETAIL_SCALE, hiddenWater } from '../lib/hydro'
import { cutLayer, gestureOf, isRegionLayer } from '../lib/tools'
import type { Ink } from '../lib/spherePaint'
import { frameBetween, frameDuration, frameFor, wrappedExtent, type Frame, type FrameTarget } from '../lib/framing'
import { nearestCopy, visibleCopies, wrapOffsets, wrapX } from '../lib/wrap'

const MAX_SCALE = 12
/** O pais sob o mouse sobe e desce nestes tempos. */
const LIFT_IN_MS = 160
const LIFT_OUT_MS = 220
const MIN_ZOOM_FACTOR = 0.8
/** Enquadrando um pais, o zoom nao passa deste tanto do mapa inteiro. */
const FRAME_MAX_FACTOR = 16

export interface SlotStats {
  area: number
  /** Area real em km2, pelo raio do corpo. */
  km2: number
  bbox: Rect
  /** O ponto mais fundo do slot (ver labelAnchors): onde o nome entra. */
  anchor: [number, number]
  /** Largura do slot na linha do anchor, em pixels do mapa. */
  span: number
}

export interface MapViewHandle {
  fit(): void
  zoomBy(factor: number): void
  focusOn(x: number, y: number, scale?: number): void
  /**
   * Centraliza o pais (ou bioma) e ajusta o zoom ao tamanho dele, animado.
   * Com `which`, mede pelo contorno, dando a volta pela emenda.
   */
  frame(target: FrameTarget, which?: { kind: 'territory' | 'biome'; slot: number }): void
  /**
   * Repinta a textura: um retangulo, ou o mapa inteiro se vier null. Com
   * `terrain`, o chao (usado pelo desenho vetorial) e repintado junto.
   */
  repaint(rect: Rect | null, terrain?: boolean): void
  /** Redesenha a tela sem repintar a textura (a sobreposicao mudou por fora). */
  refresh(): void
  /** A textura do mapa em tamanho real, para quem precisar dela pronta. */
  texture(): HTMLCanvasElement | null
  /** So o chao, com texturas, em tamanho real. */
  ground(): HTMLCanvasElement | null
  /**
   * Os contornos vetoriais prontos (costa, paises, biomas) e o chao, ou null
   * enquanto ainda estao sendo tracados.
   */
  scene(): Scene | null
  /**
   * Abre uma pincelada vinda de fora (o globo): cada `apply` roda uma
   * operacao sobre a camada armada, com a tinta, o estencil e a protecao de
   * agora, e repinta o que mudou; `end` fecha o passo como uma pincelada do
   * mapa (arrumacao do terreno, desfazer, rascunho). null sem tinta armada.
   */
  beginStroke(): PaintSession | null
  /** Avisa a cada repintura (o retangulo, ou null para o mapa todo). */
  onRepaint(listener: (rect: Rect | null) => void): () => void
}

export interface PaintSession {
  apply(op: (ink: Ink) => Rect | null): Rect | null
  end(): void
  /** Camada de terreno: todo pixel e de algum material, nao ha apagar. */
  terrain: boolean
}

interface MapViewProps {
  base: MapBase
  territory: Uint16Array
  biome: Uint16Array
  world: World
  materials: Material[]
  palette: Palette
  /** Muda quando alguma cor e editada, forcando repintura total. */
  paletteVersion: number
  /** Sobe quando a pintura assenta: hora de refazer os contornos. */
  layerVersion: number
  /** O que mudou nessa versao: so isso e retracado (null = tudo). */
  layerDirty?: LayerDirty | null
  /** So o terreno: tracar a costa inteira e caro demais para cada pincelada. */
  terrainVersion: number
  view: ViewOptions
  tool: Tool
  paintLayer: PaintLayer
  /** Slot que a ferramenta aplica. */
  activeSlot: number
  /** Apagar e alvo, nao ferramenta: o laco e o balde e que marcam a area. */
  erasing: boolean
  /** Em que fases a tinta pega: paises no solido, mares no liquido... */
  allowed: Stencil
  /** Cortar: area (laco) ou racha (traco com o tamanho do pincel). */
  cutMode: CutMode
  /** Raio do pincel, em pixels do mapa. */
  brushSize: number
  /** Preservar: a tinta so pega no vazio ou no que ja e do slot armado. */
  protect: boolean
  selection: Selection
  territoryStats: Map<number, SlotStats>
  onSelect: (selection: Selection) => void
  /** Um passo pode mexer em mais de uma camada: ver reconcileLand. */
  onStrokeEnd: (parts: { journal: Journal; layer: PaintLayer }[]) => void
  placingPoi: PoiType | null
  onPlacePoi: (x: number, y: number) => void
  onMovePoi: (id: string, x: number, y: number) => void
  /** Editando, o ponto arrastado muda de lugar; visualizando, o arrasto navega. */
  canMovePoi: boolean
  visiblePoiTypes: Set<PoiType>
  showPois: boolean
  showLabels: boolean
  /** Linhas de latitude e faixas polares: onde o globo espreme o desenho. */
  showGuides: boolean
  /** Rios, lagoas e enseadas, com quem esta em volta: de longe somem (ver hiddenWater). */
  detailWater?: Map<number, Set<number>>
  /** As marcas do modo Relevo: a camada que o pincel pinta com `paintLayer` 'relief'. */
  relief?: Uint16Array
  /** Desenho por cima do mapa (marcas, altitude, clima), no tamanho do mapa. */
  overlay?: MapOverlay | null
  /** Texto extra do que esta sob o mouse (altitude, clima...), pelo pixel. */
  hoverInfo?: (x: number, y: number) => string | null
  /** Altitude e clima do pixel, ao lado do dono e do bioma (fora do modo Relevo). */
  hoverClimate?: (x: number, y: number) => string | null
  /** O que a previa de um ponto precisa saber (a mesma das mencoes). */
  mentionEnv: MentionEnv
  /** As camadas das regioes, uma por nivel. */
  regionLayers: Record<RegionLevel, Uint16Array>
  /** Contornos e medidas das regioes, por nivel. */
  regionInfo: RegionInfo
  regions: Region[]
  roads: Road[]
  /** Terminou de tracar uma estrada nova (ferramenta Estrada). */
  onCreateRoad: (points: RoadPoint[]) => void
  /** Mexeu no tracado de uma estrada (vertice arrastado ou criado). */
  onRoadPoints: (id: string, points: RoadPoint[]) => void
  /** Cortar clicou numa estrada selecionada: divide ali. */
  onCutRoad: (id: string, x: number, y: number) => void
}

/**
 * Uma camada desenhada por cima do mapa, do tamanho dele. Quem a fornece sabe
 * desenha-la: `paint` refaz um retangulo (ou tudo, com null) a partir dos
 * dados de agora -- e chamado a cada pincelada na camada de relevo.
 */
export interface MapOverlay {
  canvas: HTMLCanvasElement
  paint(rect: Rect | null): void
  /** Opacidade do desenho sobre o mapa (0 a 1). */
  alpha: number
}

/** A fonte do nome de um ponto, igual a de .poi-name no CSS. */
const POI_NAME_FONT = '600 11.5px Inter, Segoe UI, sans-serif'
/** A do nome de capital, igual a de .poi-name--capital. */
const POI_CAPITAL_FONT = '700 12.5px Inter, Segoe UI, sans-serif'
/** Metade do pino do ponto selecionado (.poi-pin), em pixels de tela. */
const PIN_HALF = 11
/** A estrada: vermelho de mapa antigo, o traco mais fino que ainda se le. */
const ROAD_COLOR = '#a3241a'
const ROAD_WIDTH = 1.1
const ROAD_DASH = [5, 4]
/** O halo claro por baixo do tracejado, para ler sobre pais escuro. */
const ROAD_HALO = 'rgba(255,248,232,0.75)'
/** Distancias de clique na estrada e nos vertices, em pixels de tela. */
const ROAD_HIT = 6
const VERTEX_HIT = 7
/** A ponta da estrada gruda num ponto do mapa a ate tantos pixels de tela. */
const ROAD_SNAP = 10
/** Dois cliques ate tanto tempo um do outro: duplo clique (termina a estrada). */
const DOUBLE_MS = 320
/** Os nomes discretos das regioes: marrom de atlas, bem apagado. */
const REGION_HINT_INK = [92, 62, 34]
const REGION_HINT_FONT = (px: number) => 'italic 500 ' + px.toFixed(1) + 'px Georgia, "Times New Roman", serif'
/**
 * Teto da letra dos nomes discretos (fora da visao Regioes), em pixels de
 * tela: menores que o nome de um pais medio, so uma sugestao no fundo.
 */
const REGION_HINT_MAX: Record<RegionLevel, number> = { continente: 11, regiao: 10, subregiao: 9.5 }

let measureCtx: CanvasRenderingContext2D | null = null
function measurer(): CanvasRenderingContext2D | null {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d')
  return measureCtx
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v))
}

export const MapView = forwardRef<MapViewHandle, MapViewProps>(function MapView(
  props,
  ref,
) {
  const {
    base,
    territory,
    biome,
    world,
    materials,
    palette,
    paletteVersion,
    layerVersion,
    layerDirty = null,
    terrainVersion,
    view,
    tool,
    paintLayer,
    activeSlot,
    erasing,
    allowed: allowedProp,
    cutMode,
    brushSize,
    protect,
    selection,
    territoryStats,
    onSelect,
    onStrokeEnd,
    placingPoi,
    onPlacePoi,
    onMovePoi,
    canMovePoi,
    visiblePoiTypes,
    showPois,
    showLabels,
    showGuides,
    relief,
    overlay = null,
    hoverInfo,
    hoverClimate,
    regionLayers,
    regionInfo,
    regions,
    roads,
    onCreateRoad,
    onRoadPoints,
    onCutRoad,
  } = props

  /** Visao Regioes: a cor (e o nome) e do nivel escolhido, nao do pais. */
  const regionMode = view.mode === 'regioes'
  const regionLevel: RegionLevel = view.regionLevel ?? 'continente'
  /** O que o raster pinta como "territorio": na visao Regioes, a camada do nivel. */
  const shownTerritory = regionMode ? regionLayers[regionLevel] : territory
  const regionPalette = useMemo(() => {
    const list = regions.filter((r) => r.level === regionLevel)
    const max = list.reduce((m, r) => Math.max(m, r.slot), 0)
    const colors = new Uint8Array((max + 1) * 3 + 3)
    for (const r of list) {
      const [cr, cg, cb] = hexToRgb(r.color)
      colors[r.slot * 3] = cr
      colors[r.slot * 3 + 1] = cg
      colors[r.slot * 3 + 2] = cb
    }
    return colors
  }, [regions, regionLevel])
  const shownPalette: Palette = regionMode ? { ...palette, territory: regionPalette, borderless: undefined } : palette
  /** Os contornos das regioes do nivel em uso, com a ficha de cada uma. */
  const regionEntries = useMemo(() => {
    const out: SceneEntry<Region>[] = []
    for (const level of REGION_LEVELS) {
      const shapes = regionInfo[level].shapes
      for (const r of regions) {
        if (r.level !== level) continue
        const shape = shapes.get(r.slot)
        if (shape) out.push({ entity: r, shape })
      }
    }
    return out
  }, [regionInfo, regions])

  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const compositeRef = useRef<{
    canvas: HTMLCanvasElement
    ctx: CanvasRenderingContext2D
  } | null>(null)
  /** So o chao, com texturas: o fundo do desenho vetorial. */
  const groundRef = useRef<{
    canvas: HTMLCanvasElement
    ctx: CanvasRenderingContext2D
  } | null>(null)

  const [size, setSize] = useState({ w: 0, h: 0 })
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, scale: 1 })
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null)
  /** O mar cujo nome esta sob o mouse: o nome acende (ver seaLabelAt). */
  const [hoverSea, setHoverSea] = useState(0)
  const [draggingPoi, setDraggingPoi] = useState<string | null>(null)
  /** A estrada sendo tracada com a ferramenta Estrada (pontos em pixels do mapa). */
  const [roadDraft, setRoadDraft] = useState<RoadPoint[]>([])
  /** O vertice de estrada sendo arrastado: os pontos ja com ele no lugar novo. */
  const roadDrag = useRef<{ id: string; index: number; points: RoadPoint[]; moved: boolean } | null>(null)
  /** O ultimo clique da ferramenta Estrada, para reconhecer o duplo clique. */
  const lastRoadClick = useRef({ t: 0, x: 0, y: 0 })
  /** Traco do laco em andamento, em coordenadas da imagem. */
  const lassoRef = useRef<{ x: number; y: number }[] | null>(null)
  /** Pincelada em andamento: o diario, o ultimo ponto e a area mexida. */
  const strokeRef = useRef<{
    journal: Journal
    last: { x: number; y: number }
    dirty: Rect | null
  } | null>(null)
  /** Enquanto a mao pinta, o contorno esta atrasado e a textura raster vale. */
  const staleRef = useRef(true)
  /**
   * Enquanto o mapa esta sendo arrastado ou ampliado, vale a textura raster:
   * ela custa um drawImage por quadro, enquanto o vetor refaz milhares de
   * segmentos. Parou de mexer, o vetor volta e a imagem fica afiada.
   */
  const busyRef = useRef(false)
  const busyTimer = useRef<number | null>(null)
  const markBusy = useCallback(() => {
    busyRef.current = true
    if (busyTimer.current) clearTimeout(busyTimer.current)
    busyTimer.current = window.setTimeout(() => {
      busyRef.current = false
      bumpFrame((n) => n + 1)
    }, 140)
  }, [])
  const [, bumpFrame] = useState(0)
  const animation = useRef<number | null>(null)

  /**
   * Paises levantados pelo mouse: o de baixo do cursor sobe, o que ficou para
   * tras desce -- os dois animados, entao pode haver mais de um no ar.
   */
  const lifts = useRef(new Map<string, { kind: 'territory' | 'biome'; slot: number; t: number; up: boolean }>())
  const liftFrame = useRef<number | null>(null)
  const liftTo = useCallback((target: { kind: 'territory' | 'biome'; slot: number } | null) => {
    const key = target ? target.kind + ':' + target.slot : null
    let changed = false
    for (const [k, lift] of lifts.current) {
      const up = k === key
      if (lift.up !== up) {
        lift.up = up
        changed = true
      }
    }
    if (target && key && !lifts.current.has(key)) {
      lifts.current.set(key, { ...target, t: 0, up: true })
      changed = true
    }
    if (!changed || liftFrame.current !== null) return
    let last = performance.now()
    const step = (now: number) => {
      const dt = now - last
      last = now
      let moving = false
      for (const [k, lift] of lifts.current) {
        lift.t = clamp(lift.t + (lift.up ? dt / LIFT_IN_MS : -dt / LIFT_OUT_MS), 0, 1)
        if (!lift.up && lift.t === 0) lifts.current.delete(k)
        else if (lift.up ? lift.t < 1 : true) moving = true
      }
      bumpFrame((n) => n + 1)
      liftFrame.current = moving ? requestAnimationFrame(step) : null
    }
    liftFrame.current = requestAnimationFrame(step)
  }, [])
  useEffect(
    () => () => {
      if (liftFrame.current !== null) cancelAnimationFrame(liftFrame.current)
    },
    [],
  )

  const seaSlots = useMemo(
    () => new Set(world.territories.filter((t) => t.kind === 'sea').map((t) => t.slot)),
    [world.territories],
  )

  /* ------------------------------------------------------------- dimensoes */
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ w: Math.round(width), h: Math.round(height) })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const fitScale = useMemo(() => {
    if (!size.w || !size.h) return 1
    return Math.min(size.w / base.width, size.h / base.height)
  }, [size, base.width, base.height])

  const fit = useCallback(() => {
    if (!size.w || !size.h) return
    setViewport({
      x: (size.w - base.width * fitScale) / 2,
      y: (size.h - base.height * fitScale) / 2,
      scale: fitScale,
    })
  }, [fitScale, size, base.width, base.height])

  const fitted = useRef(false)
  useLayoutEffect(() => {
    if (fitted.current || !size.w || !size.h) return
    fitted.current = true
    fit()
  }, [fit, size])

  /* ------------------------------------------------------------- pintura */
  // Cortar solta do dono o que pegar, sem precisar armar nada (ver cutLayer).
  const cutting = tool === 'cut'
  const targetLayer: PaintLayer = cutting ? cutLayer(paintLayer) : paintLayer
  const activeLayer =
    targetLayer === 'territory'
      ? territory
      : targetLayer === 'biome'
        ? biome
        : targetLayer === 'relief' && relief
          ? relief
          : isRegionLayer(targetLayer)
            ? regionLayers[targetLayer]
            : base.terrain
  // No terreno nao existe "apagar": todo pixel e de algum material.
  const pintandoTerreno = targetLayer === 'terrain'
  const paintValue = cutting || (erasing && !pintandoTerreno) ? 0 : activeSlot
  const temTinta = cutting || pintandoTerreno || erasing || activeSlot !== 0
  // No terreno todo pixel e de alguem: proteger ali nao faz sentido. Cortando
  // com Preservar, so o territorio armado (da mesma camada) e cortado.
  const keep =
    protect && !pintandoTerreno && activeSlot !== 0 && targetLayer === paintLayer ? activeSlot : null
  // O corte vale em qualquer fase: soltar o dono nao depende do chao.
  const allowed = cutting ? null : allowedProp
  const areaTool = gestureOf(tool, cutMode) === 'area'
  const strokeTool = gestureOf(tool, cutMode) === 'stroke'

  /* ----------------------------------------------------- textura composta */
  const repaintListeners = useRef(new Set<(rect: Rect | null) => void>())
  const repaint = useCallback(
    (rect: Rect | null, terrainToo = false) => {
      const composite = compositeRef.current
      if (!composite) return
      // As fronteiras consultam o vizinho, entao a area repintada cresce 2px.
      const area = rect
        ? padRect(rect, 2, base)
        : rectOf(0, 0, base.width - 1, base.height - 1)
      paintComposite(composite.ctx, base, shownTerritory, biome, shownPalette, view, area)
      if (terrainToo && groundRef.current) {
        paintTerrain(groundRef.current.ctx, base, palette, area)
      }
      // A pintura mudou: o contorno vetorial ficou velho ate a proxima
      // tracagem, e ate la quem aparece na tela e a textura raster.
      staleRef.current = true
      bumpFrame((n) => n + 1)
      for (const listener of repaintListeners.current) listener(rect && area)
    },
    [base, shownTerritory, biome, shownPalette, view],
  )

  /**
   * Repinta o que a pincelada mudou. Na camada de relevo so a sobreposicao
   * muda: o mapa por baixo (e o contorno vetorial dele) segue valendo.
   */
  const paintDirty = (rect: Rect) => {
    if (targetLayer === 'relief') {
      overlay?.paint(padRect(rect, 1, base))
      bumpFrame((n) => n + 1)
      for (const listener of repaintListeners.current) listener(rect)
      return
    }
    repaint(rect, pintandoTerreno)
  }

  useLayoutEffect(() => {
    const canvas = document.createElement('canvas')
    canvas.width = base.width
    canvas.height = base.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    compositeRef.current = { canvas, ctx }
    paintComposite(
      ctx,
      base,
      shownTerritory,
      biome,
      shownPalette,
      view,
      rectOf(0, 0, base.width - 1, base.height - 1),
    )
    bumpFrame((n) => n + 1)
    return () => {
      compositeRef.current = null
    }
    // Repintura total so quando o gabarito, as cores ou as camadas visiveis
    // mudam -- jamais a cada pincelada.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, view, paletteVersion])

  // Chaves do que o chao e a costa realmente leem: trocar a cor de um pais
  // nao pode repintar as texturas do chao nem retracar a costa.
  const groundKey = useMemo(() => JSON.stringify(materials), [materials])
  const phaseKey = useMemo(() => materials.map((m) => m.code + ':' + m.phase).join(','), [materials])

  // O chao do vetor so depende do terreno e dos materiais, nao da visao.
  useLayoutEffect(() => {
    const canvas = document.createElement('canvas')
    canvas.width = base.width
    canvas.height = base.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    paintTerrain(ctx, base, palette, rectOf(0, 0, base.width - 1, base.height - 1))
    groundRef.current = { canvas, ctx }
    bumpFrame((n) => n + 1)
    return () => {
      groundRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, groundKey])

  /* --------------------------------------------------- mascara da selecao */
  const selectionMask = useMemo(() => {
    if (selection?.kind !== 'territory' && selection?.kind !== 'biome') return null
    const layer = selection.kind === 'territory' ? territory : biome
    const stats =
      selection.kind === 'territory' ? territoryStats.get(selection.slot) : undefined
    const bbox = stats?.bbox ?? rectOf(0, 0, base.width - 1, base.height - 1)
    const w = bbox.x1 - bbox.x0 + 1
    const h = bbox.y1 - bbox.y0 + 1
    if (w <= 0 || h <= 0) return null
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    const image = ctx.createImageData(w, h)
    const out = image.data
    const entity =
      selection.kind === 'territory'
        ? world.territories.find((t) => t.slot === selection.slot)
        : world.biomes.find((b) => b.slot === selection.slot)
    const [r, g, b] = hexToRgb(entity ? entityColor(entity) : '#888888').map((c) =>
      Math.round(c * SELECT_DARKEN),
    )
    let found = false
    for (let y = 0; y < h; y++) {
      const src = (bbox.y0 + y) * base.width + bbox.x0
      const dst = y * w
      for (let x = 0; x < w; x++) {
        const i = src + x
        if (layer[i] !== selection.slot) continue
        found = true
        // So a borda, na cor do pais escurecida: um veu mudaria a cor dele.
        const gx = bbox.x0 + x
        const gy = bbox.y0 + y
        const edge =
          gy === 0 || gy === base.height - 1 ||
          layer[gx > 0 ? i - 1 : i + base.width - 1] !== selection.slot ||
          layer[gx < base.width - 1 ? i + 1 : i - base.width + 1] !== selection.slot ||
          layer[i - base.width] !== selection.slot ||
          layer[i + base.width] !== selection.slot
        if (!edge) continue
        const o = (dst + x) * 4
        out[o] = r
        out[o + 1] = g
        out[o + 2] = b
        out[o + 3] = 255
      }
    }
    if (!found) return null
    ctx.putImageData(image, 0, 0)
    return { canvas, x: bbox.x0, y: bbox.y0 }
  }, [selection, territory, biome, territoryStats, base.width, base.height, world.territories, world.biomes])

  /* ------------------------------------------------------------- contornos */
  const [solidShape, setSolidShape] = useState<Shape | null>(null)
  /** O primeiro tracado da costa ja aconteceu (mesmo que nao haja costa). */
  const [solidReady, setSolidReady] = useState(false)
  /** De que versao do terreno e a costa tracada: quem pede a cena quer a de agora. */
  const [coastOf, setCoastOf] = useState(-1)
  const [shapes, setShapes] = useState<{
    territory: Map<number, Shape>
    biome: Map<number, Shape>
    /** A layerVersion que estes contornos tracaram. */
    version: number
  } | null>(null)

  /** Quem traca a costa fora da tela (criado na primeira vez). */
  const coastWorker = useRef<Worker | null>(null)
  const coastAsk = useRef(0)
  useEffect(() => () => coastWorker.current?.terminate(), [])

  useEffect(() => {
    let alive = true
    const id = ++coastAsk.current
    const apply = (loops: Float32Array[]) => {
      if (!alive) return
      setSolidShape(loops.length ? toShape(loops) : null)
      setSolidReady(true)
      setCoastOf(terrainVersion)
      bumpFrame((n) => n + 1)
    }
    // A costa e o contorno de tudo que e solido. So muda quando o terreno ou
    // as fases mudam; e tracada num worker (o pincel nao espera), sobre uma
    // copia do terreno. Sem worker, em outro quadro, como antes.
    const timer = setTimeout(() => {
      const req = {
        terrain: base.terrain.slice(),
        phaseBit: base.phaseBit.slice(),
        solid: PHASE_BIT.solid,
        width: base.width,
        height: base.height,
      }
      let worker = coastWorker.current
      if (!worker && typeof Worker !== 'undefined') {
        try {
          worker = new Worker(new URL('../lib/coastWorker.ts', import.meta.url), { type: 'module' })
          coastWorker.current = worker
        } catch {
          worker = null
        }
      }
      if (!worker) {
        apply(coastLoops(req))
        return
      }
      const onReply = (event: MessageEvent<CoastReply>) => {
        if (event.data.id !== id) return
        worker.removeEventListener('message', onReply)
        // Pediu-se outra costa depois desta: ela e que vale.
        if (id === coastAsk.current) apply(event.data.loops)
      }
      worker.addEventListener('message', onReply)
      worker.postMessage({ id, ...req } satisfies CoastRequest, [req.terrain.buffer, req.phaseBit.buffer])
    }, 0)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [base, terrainVersion, phaseKey])

  // Refaz os contornos quando a pintura assenta -- nunca durante a pincelada.
  // Se a versao anterior ja esta tracada e se sabe o que mudou, so os slots
  // tocados sao retracados, no recorte deles.
  const shapesRef = useRef(shapes)
  shapesRef.current = shapes
  useEffect(() => {
    const prev = shapesRef.current
    const known = layerDirty?.version === layerVersion && prev?.version === layerVersion - 1
    const build = (layer: Uint16Array, old: Map<number, Shape> | undefined, change: LayerChange | null) => {
      if (known && old && change) {
        const out = new Map(old)
        const loops = change.crop.width > 0 ? traceCrop(change.crop) : new Map()
        for (const slot of change.slots) {
          const l = loops.get(slot)
          const shape = l ? toShape(l) : null
          if (shape) out.set(slot, shape)
          else out.delete(slot)
        }
        return out
      }
      const out = new Map<number, Shape>()
      for (const [slot, loops] of traceLayer(layer, base.width, base.height)) {
        const shape = toShape(loops)
        if (shape) out.set(slot, shape)
      }
      return out
    }
    setShapes({
      territory: build(territory, prev?.territory, layerDirty?.territory ?? null),
      biome: build(biome, prev?.biome, layerDirty?.biome ?? null),
      version: layerVersion,
    })
    staleRef.current = false
    bumpFrame((n) => n + 1)
    // layerDirty anda junto com layerVersion; nao precisa disparar sozinho.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layerVersion, territory, biome, base.width, base.height])

  const scene: Scene | null = useMemo(() => {
    if (!shapes) return null
    const territories = []
    for (const entity of world.territories) {
      const shape = shapes.territory.get(entity.slot)
      if (shape) territories.push({ entity, shape })
    }
    const biomes = []
    for (const entity of world.biomes) {
      const shape = shapes.biome.get(entity.slot)
      if (shape) biomes.push({ entity, shape })
    }
    return { solid: solidShape, terrain: null, territories, biomes }
  }, [shapes, solidShape, world.territories, world.biomes])

  /* ---------------------------------------------------------------- desenho */
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const composite = compositeRef.current
    if (!canvas || !composite || !size.w || !size.h) return
    const dpr = window.devicePixelRatio || 1
    if (canvas.width !== size.w * dpr || canvas.height !== size.h * dpr) {
      canvas.width = size.w * dpr
      canvas.height = size.h * dpr
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const { x, y, scale } = viewport

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#09131b'
    ctx.fillRect(0, 0, size.w, size.h)

    // O mapa da a volta: ele se repete de lado, como um carrossel. A largura
    // de uma copia e a origem caem em pixel inteiro do aparelho -- assim a
    // emenda entre duas copias nao vira um fio claro no meio do pais.
    const span = Math.max(1, Math.round(base.width * scale * dpr)) / dpr
    const s = span / base.width
    const ox = Math.round(x * dpr) / dpr
    const oy = Math.round(y * dpr) / dpr
    const copies = visibleCopies(ox, span, size.w)
    const inCopy = (k: number, clip: boolean, draw: () => void) => {
      ctx.save()
      if (clip) {
        ctx.beginPath()
        ctx.rect(ox + k * span, 0, span, size.h)
        ctx.clip()
      }
      ctx.translate(ox + k * span, oy)
      ctx.scale(s, s)
      ctx.imageSmoothingEnabled = s < 1
      ctx.imageSmoothingQuality = 'high'
      draw()
      ctx.restore()
    }

    // Com os contornos em dia, o mapa sai em vetor: fronteira afiada em
    // qualquer zoom. Durante a pincelada vale a textura raster, que acompanha
    // a mao em tempo real.
    const ground = groundRef.current
    const vectorScene =
      scene && ground && solidReady && !staleRef.current && !busyRef.current
        ? { ...scene, terrain: ground.canvas }
        : null
    const levelEntries = regionMode ? regionEntries.filter((e) => e.entity.level === regionLevel) : null
    const drawOptions = {
      base,
      materials,
      view,
      scale: s,
      selection,
      hidden: hiddenSlots,
      cover: coverSlots,
      overlay,
      regions: levelEntries,
    }
    for (const k of copies) {
      inCopy(k, true, () => {
        if (vectorScene) drawScene(ctx, vectorScene, drawOptions)
        else {
          ctx.drawImage(composite.canvas, 0, 0)
          if (selectionMask) ctx.drawImage(selectionMask.canvas, selectionMask.x, selectionMask.y)
        }
        if (overlay) {
          ctx.globalAlpha = overlay.alpha
          ctx.drawImage(overlay.canvas, 0, 0)
          ctx.globalAlpha = 1
        }
      })
    }

    // O pais sob o mouse, levantado. Por ultimo o que esta subindo, para
    // ficar por cima do que esta descendo. Sem recorte: levantado, ele pode
    // passar por cima da copia vizinha.
    if (scene && lifts.current.size > 0 && (vectorScene || !staleRef.current)) {
      const ordered = [...lifts.current.values()].sort((a, b) => Number(a.up) - Number(b.up))
      for (const lift of ordered) {
        const eased = 1 - Math.pow(1 - lift.t, 3)
        for (const phase of ['shadow', 'body'] as const) {
          for (const k of copies) {
            inCopy(k, false, () =>
              drawLifted(
                ctx,
                vectorScene ?? scene,
                drawOptions,
                lift,
                eased,
                phase,
                vectorScene ? undefined : composite.canvas,
              ),
            )
          }
        }
      }
    }

    // As regioes, discretas (fora da visao delas): um contorno pontilhado bem
    // fino do nivel que o zoom mostra, e o nome em letras de atlas.
    const zoomNow = viewport.scale / fitScale
    const hints = !regionMode && showLabels && view.regionHints !== false && vectorScene
      ? REGION_LEVELS.map((level) => ({ level, alpha: regionHintAlpha(level, zoomNow) })).filter((h) => h.alpha > 0.02)
      : []
    for (const { level, alpha } of hints) {
      const entries = regionEntries.filter((e) => e.entity.level === level)
      if (!entries.length) continue
      for (const k of copies) {
        inCopy(k, true, () => {
          ctx.lineWidth = 1 / s
          ctx.setLineDash([1.5 / s, 3.5 / s])
          ctx.lineCap = 'round'
          ctx.strokeStyle = 'rgba(' + REGION_HINT_INK.join(',') + ',' + (0.26 * alpha).toFixed(3) + ')'
          for (const e of entries) ctx.stroke(strokePath(e.shape, base.width))
          ctx.setLineDash([])
        })
      }
    }

    // As estradas: tracejado vermelho fino, so de perto (ou desenhando uma).
    const selectedRoad = selection?.kind === 'road' ? selection.id : null
    const roadsAlpha = Math.max(roadAlpha(zoomNow), tool === 'road' ? 1 : 0)
    if (roads.length && (roadsAlpha > 0 || selectedRoad)) {
      for (const k of copies) {
        inCopy(k, false, () => {
          ctx.lineJoin = 'round'
          ctx.lineCap = 'round'
          for (const road of roads) {
            const pts = roadDrag.current?.id === road.id ? roadDrag.current.points : road.points
            if (pts.length < 2) continue
            const selected = road.id === selectedRoad
            const a = selected ? 1 : roadsAlpha
            if (a <= 0) continue
            const path = new Path2D()
            path.moveTo(pts[0]![0], pts[0]![1])
            for (let i = 1; i < pts.length; i++) path.lineTo(pts[i]![0], pts[i]![1])
            const width = (selected ? ROAD_WIDTH * 1.9 : ROAD_WIDTH) / s
            ctx.globalAlpha = a
            ctx.setLineDash([])
            ctx.strokeStyle = ROAD_HALO
            ctx.lineWidth = width + 1.3 / s
            ctx.stroke(path)
            ctx.setLineDash(ROAD_DASH.map((d) => d / s))
            ctx.strokeStyle = ROAD_COLOR
            ctx.lineWidth = width
            ctx.stroke(path)
            ctx.setLineDash([])
            if (selected && canMovePoi) {
              for (const [px, py] of pts) {
                ctx.beginPath()
                ctx.arc(px, py, 3.4 / s, 0, Math.PI * 2)
                ctx.fillStyle = '#fffaf0'
                ctx.fill()
                ctx.lineWidth = 1.4 / s
                ctx.strokeStyle = ROAD_COLOR
                ctx.stroke()
              }
            }
          }
          ctx.globalAlpha = 1
        })
      }
    }

    // A estrada sendo tracada, com o elastico ate o mouse.
    const draft = roadDraft
    if (tool === 'road' && draft.length) {
      const toScreen = (p: RoadPoint) => [p[0] * scale + x, p[1] * scale + y] as const
      ctx.beginPath()
      const [sx0, sy0] = toScreen(draft[0]!)
      ctx.moveTo(sx0, sy0)
      for (let i = 1; i < draft.length; i++) {
        const [sx, sy] = toScreen(draft[i]!)
        ctx.lineTo(sx, sy)
      }
      if (cursor) {
        const last = draft[draft.length - 1]!
        ctx.lineTo(nearestCopy(cursor.x, last[0], base.width) * scale + x, cursor.y * scale + y)
      }
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.strokeStyle = ROAD_HALO
      ctx.lineWidth = 3
      ctx.stroke()
      ctx.setLineDash(ROAD_DASH)
      ctx.strokeStyle = ROAD_COLOR
      ctx.lineWidth = 1.6
      ctx.stroke()
      ctx.setLineDash([])
      for (const p of draft) {
        const [sx, sy] = toScreen(p)
        ctx.beginPath()
        ctx.arc(sx, sy, 3, 0, Math.PI * 2)
        ctx.fillStyle = ROAD_COLOR
        ctx.fill()
      }
    }

    if (showGuides) drawLatitudeGuides(ctx, size.w, base.height * s, 0, oy, size.w)

    // Os nomes discretos das regioes, por baixo dos nomes dos paises.
    for (const { level, alpha } of hints) {
      const stats = regionInfo[level].stats
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (const r of regions) {
        if (r.level !== level) continue
        const st = stats.get(r.slot)
        if (!st) continue
        const [ax, ay] = r.labelPos ?? st.anchor
        const width = Math.max(st.span, (st.bbox.x1 - st.bbox.x0) * 0.6) * scale
        const px = Math.max(8.5, Math.min(REGION_HINT_MAX[level], width / Math.max(4, r.name.length) / 1.6))
        ctx.font = REGION_HINT_FONT(px)
        ctx.letterSpacing = (px * 0.14).toFixed(1) + 'px'
        ctx.fillStyle = 'rgba(' + REGION_HINT_INK.join(',') + ',' + (0.32 * alpha).toFixed(3) + ')'
        const text = r.name.toLocaleUpperCase('pt-BR')
        for (const k of copies) {
          const sx = (ax + k * base.width) * scale + x
          if (sx < -400 || sx > size.w + 400) continue
          ctx.fillText(text, sx + px * 0.07, ay * scale + y)
        }
      }
      ctx.letterSpacing = '0px'
    }

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    for (const label of labels.countries) {
      ctx.font = labelFont(label.size, label.sea)
      ctx.letterSpacing = label.tracking.toFixed(2) + 'px'
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'
      ctx.lineWidth = Math.max(2, label.size / 4)
      ctx.fillStyle = regionMode
        ? '#3a2614'
        : label.sea
          ? label.slot === hoverSea
            ? '#0b6a96'
            : '#2b4a5c'
          : '#1b252f'
      const lineHeight = label.size * 1.15
      const top = label.y - (lineHeight * (label.lines.length - 1)) / 2
      // O espacamento entra tambem depois da ultima letra: meio passo de volta.
      const lx = label.x + label.tracking / 2
      label.lines.forEach((line, k) => {
        ctx.strokeText(line, lx, top + k * lineHeight)
        ctx.fillText(line, lx, top + k * lineHeight)
      })
    }
    ctx.letterSpacing = '0px'

    // Traco do laco em andamento, ja mostrando a volta que vai fechar.
    const lasso = lassoRef.current
    if (lasso && lasso.length > 1) {
      ctx.beginPath()
      ctx.moveTo(lasso[0].x * scale + x, lasso[0].y * scale + y)
      for (let i = 1; i < lasso.length; i++) {
        ctx.lineTo(lasso[i].x * scale + x, lasso[i].y * scale + y)
      }
      ctx.closePath()
      ctx.fillStyle = cutting ? 'rgba(255,120,110,0.25)' : 'rgba(255,211,122,0.25)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(0,0,0,0.65)'
      ctx.lineWidth = 3
      ctx.stroke()
      ctx.setLineDash([7, 5])
      ctx.strokeStyle = '#ffe9b0'
      ctx.lineWidth = 1.5
      ctx.stroke()
      ctx.setLineDash([])
    }

    // O tamanho do pincel, no lugar onde ele vai encostar.
    if (cursor && strokeTool && temTinta && !placingPoi) {
      ctx.beginPath()
      ctx.arc(cursor.x * scale + x, cursor.y * scale + y, Math.max(2, brushSize * scale), 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(0,0,0,0.6)'
      ctx.lineWidth = 3
      ctx.stroke()
      ctx.strokeStyle = cutting || (erasing && !pintandoTerreno) ? '#ff9b8f' : '#ffe9b0'
      ctx.lineWidth = 1.5
      ctx.stroke()
    }
  })

  /* ------------------------------------------------------------- interacao */
  const toImage = useCallback(
    (clientX: number, clientY: number) => {
      const rect = containerRef.current?.getBoundingClientRect()
      if (!rect) return { x: 0, y: 0 }
      return {
        x: (clientX - rect.left - viewport.x) / viewport.scale,
        y: (clientY - rect.top - viewport.y) / viewport.scale,
      }
    },
    [viewport],
  )

  const slotAt = useCallback(
    (ix: number, iy: number, layer: Uint16Array) => {
      // Qualquer copia do mapa vale: x volta para o mapa de verdade.
      const px = Math.floor(wrapX(ix, base.width))
      const py = Math.floor(iy)
      if (py < 0 || py >= base.height) return 0
      return layer[py * base.width + px]
    },
    [base],
  )

  const stopAnimation = useCallback(() => {
    if (animation.current) cancelAnimationFrame(animation.current)
    animation.current = null
  }, [])

  /** Leva a vista ate `target`, com o zoom proporcional (ver frameBetween). */
  const animateTo = (target: Frame) => {
    stopAnimation()
    const from = { ...viewport }
    const view = { w: size.w, h: size.h }
    const duration = frameDuration(from, target, view)
    const start = performance.now()
    const step = (now: number) => {
      const t = (now - start) / duration
      // Raster durante o caminho, vetor afiado ao chegar (ver busyRef).
      markBusy()
      setViewport(frameBetween(from, target, view, t))
      animation.current = t < 1 ? requestAnimationFrame(step) : null
    }
    animation.current = requestAnimationFrame(step)
  }

  const zoomAt = useCallback(
    (factor: number, cx: number, cy: number) => {
      stopAnimation()
      markBusy()
      setViewport((vp) => {
        const next = clamp(vp.scale * factor, fitScale * MIN_ZOOM_FACTOR, MAX_SCALE)
        const ratio = next / vp.scale
        return { scale: next, x: cx - (cx - vp.x) * ratio, y: cy - (cy - vp.y) * ratio }
      })
    },
    [fitScale, markBusy, stopAnimation],
  )

  useImperativeHandle(
    ref,
    () => ({
      fit,
      zoomBy: (factor: number) => zoomAt(factor, size.w / 2, size.h / 2),
      repaint,
      refresh: () => bumpFrame((n) => n + 1),
      texture: () => compositeRef.current?.canvas ?? null,
      ground: () => groundRef.current?.canvas ?? null,
      scene: () => {
        const ground = groundRef.current
        if (!scene || !ground || !solidReady || staleRef.current) return null
        // Contornos tracados numa versao anterior (o estado novo ainda nao
        // chegou a esta renderizacao): quem pede espera e tenta de novo.
        if (shapes?.version !== layerVersion || coastOf !== terrainVersion) return null
        return { ...scene, terrain: ground.canvas }
      },
      beginStroke: () => {
        if (!temTinta) return null
        const journal = new Journal()
        let dirty: Rect | null = null
        const ink: Ink = { target: activeLayer, base, value: paintValue, allowed, journal, keep }
        return {
          terrain: pintandoTerreno,
          apply: (op) => {
            const changed = op(ink)
            if (changed) {
              dirty = unionRect(dirty, changed)
              paintDirty(changed)
            }
            return changed
          },
          end: () => {
            if (journal.size > 0) finishStroke(journal, dirty)
          },
        }
      },
      onRepaint: (listener) => {
        repaintListeners.current.add(listener)
        return () => {
          repaintListeners.current.delete(listener)
        }
      },
      focusOn: (tx: number, ty: number, scale?: number) => {
        const targetScale = scale ?? Math.max(viewport.scale, fitScale * 3)
        // Vai ate a copia mais perto, sem atravessar o mundo.
        const near = (size.w / 2 - viewport.x) / viewport.scale
        const cx = nearestCopy(tx, near, base.width)
        animateTo({
          scale: targetScale,
          x: size.w / 2 - cx * targetScale,
          y: size.h / 2 - ty * targetScale,
        })
      },
      frame: (target: FrameTarget, which?: { kind: 'territory' | 'biome'; slot: number }) => {
        if (!size.w || !size.h) return
        const list = which && scene ? (which.kind === 'territory' ? scene.territories : scene.biomes) : []
        const shape = which && list.find((e) => e.entity.slot === which.slot)?.shape
        const extent = shape ? wrappedExtent(shape.loops, base.width) : null
        const f = frameFor(extent ? { ...target, extent } : target, base.width, size, fitScale, Math.min(MAX_SCALE, fitScale * FRAME_MAX_FACTOR))
        const near = (size.w / 2 - viewport.x) / viewport.scale
        const c = (size.w / 2 - f.x) / f.scale
        animateTo({ ...f, x: f.x - (nearestCopy(c, near, base.width) - c) * f.scale })
      },
    }),
    // Sem lista: a pincelada de fora tem de ver a tinta e a camada de agora.
  )

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = el.getBoundingClientRect()
      zoomAt(
        Math.exp(-event.deltaY * 0.0016),
        event.clientX - rect.left,
        event.clientY - rect.top,
      )
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  /* --------------------------------------------------------------- estradas */
  const roadDraftRef = useRef(roadDraft)
  roadDraftRef.current = roadDraft
  const onCreateRoadRef = useRef(onCreateRoad)
  onCreateRoadRef.current = onCreateRoad
  // Enter termina, Backspace desfaz o ultimo ponto, Esc cancela. Escuta antes
  // do editor (captura), para o Esc nao desmarcar a ficha no meio do tracado.
  useEffect(() => {
    if (tool !== 'road') {
      setRoadDraft([])
      return
    }
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable) return
      const draft = roadDraftRef.current
      if (!draft.length) return
      if (event.key === 'Enter') {
        setRoadDraft([])
        if (draft.length >= 2) onCreateRoadRef.current(draft)
      } else if (event.key === 'Backspace') setRoadDraft(draft.slice(0, -1))
      else if (event.key === 'Escape') setRoadDraft([])
      else return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [tool])

  /** Um clique da ferramenta Estrada: mais um ponto; o duplo clique termina. */
  const addRoadPoint = (x: number, y: number, clientX: number, clientY: number) => {
    const now = performance.now()
    const last = lastRoadClick.current
    const draft = roadDraftRef.current
    if (now - last.t < DOUBLE_MS && Math.hypot(clientX - last.x, clientY - last.y) < 6) {
      lastRoadClick.current = { t: 0, x: 0, y: 0 }
      setRoadDraft([])
      if (draft.length >= 2) onCreateRoad(draft)
      return
    }
    lastRoadClick.current = { t: now, x: clientX, y: clientY }
    // Cada ponto fica na copia mais perto do anterior: a estrada atravessa a
    // emenda sem dar a volta ao mundo.
    let px = draft.length ? nearestCopy(x, draft[draft.length - 1]![0], base.width) : wrapX(x, base.width)
    let py = y
    const snap = snapToPoi(px, py, world.pois, ROAD_SNAP / viewport.scale, base.width)
    if (snap) {
      px = snap.x
      py = snap.y
    }
    setRoadDraft([...draft, [Math.round(px * 100) / 100, Math.round(py * 100) / 100]])
  }

  /** A estrada sob o clique (so as que aparecem neste zoom, ou a selecionada). */
  const roadAt = (x: number, y: number): string | null => {
    const zoomNow = viewport.scale / fitScale
    const anyShown = roadAlpha(zoomNow) > 0
    let best: { id: string; dist: number } | null = null
    for (const road of roads) {
      if (!anyShown && !(selection?.kind === 'road' && selection.id === road.id)) continue
      const hit = nearestOnRoad(road.points, x, y, base.width)
      if (hit && hit.dist * viewport.scale <= ROAD_HIT && (!best || hit.dist < best.dist)) {
        best = { id: road.id, dist: hit.dist }
      }
    }
    return best?.id ?? null
  }

  const gesture = useRef({
    mode: 'idle' as 'idle' | 'pan' | 'lasso' | 'paint' | 'vertex',
    /** O gesto comecou num ponto: soltar sem arrastar nao troca a ficha dele. */
    fromPoi: false,
    moved: false,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
  })

  /**
   * Fecha a pincelada. Mexer no terreno pode deixar pais pintado em cima de
   * agua nova (ou mar em terra nova): a arrumacao entra no mesmo passo, para
   * um Ctrl+Z desfazer tudo de uma vez.
   */
  const finishStroke = (journal: Journal, dirty: Rect | null) => {
    const parts: { journal: Journal; layer: PaintLayer }[] = [{ journal, layer: targetLayer }]
    if (pintandoTerreno && dirty) {
      const area = padRect(dirty, 2, base)
      // Fecha a emenda com o terreno que ja existia: sem isso, um fio de agua
      // preso entre a terra velha e a nova vira uma linha no meio do
      // continente. Entra no mesmo diario, entao o desfazer leva tudo.
      if (closeSeams(base.terrain, base.width, base.height, area, paintValue, journal) > 0) {
        repaint(area, true)
      }
      const bits = new Map(
        world.territories.map((t) => [t.slot, PHASE_BIT[TERRITORY_PHASE[t.kind]]]),
      )
      const jt = new Journal()
      const jb = new Journal()
      reconcileTerrain(base, territory, biome, area, (slot) => bits.get(slot) ?? 0, jt, jb)
      if (jt.size > 0) parts.push({ journal: jt, layer: 'territory' })
      if (jb.size > 0) parts.push({ journal: jb, layer: 'biome' })
      if (jt.size > 0 || jb.size > 0) repaint(area)
    }
    onStrokeEnd(parts)
  }

  /**
   * Roda a tinta em cada copia do trecho [x0, x1] que cai dentro do mapa: o
   * pincel (ou o laco) que passa da emenda pinta tambem do outro lado.
   */
  const acrossSeam = (x0: number, x1: number, op: (dx: number) => Rect | null): Rect | null => {
    let dirty: Rect | null = null
    for (const dx of wrapOffsets(x0, x1, base.width)) dirty = unionRect(dirty, op(dx))
    return dirty
  }

  const onPointerDown = (event: React.PointerEvent) => {
    const g = gesture.current
    stopAnimation()
    ;(event.currentTarget as Element).setPointerCapture?.(event.pointerId)
    const armed = event.button === 0 && !placingPoi

    // A estrada selecionada, editando: cortar, arrastar vertice, Alt+clique cria um.
    const selRoad = selection?.kind === 'road' ? roads.find((r) => r.id === selection.id) : undefined
    if (armed && selRoad && canMovePoi) {
      const here = toImage(event.clientX, event.clientY)
      const hit = nearestOnRoad(selRoad.points, here.x, here.y, base.width)
      const onLine = !!hit && hit.dist * viewport.scale <= ROAD_HIT + 2
      if (tool === 'cut' && onLine) {
        onCutRoad(selRoad.id, here.x, here.y)
        g.mode = 'idle'
        return
      }
      if (tool === 'select' || (tool === 'road' && roadDraftRef.current.length === 0)) {
        if (event.altKey && onLine && hit) {
          onRoadPoints(selRoad.id, insertVertex(selRoad.points, hit.seg, hit.x, hit.y))
          g.mode = 'idle'
          return
        }
        const v = vertexAt(selRoad.points, here.x, here.y, VERTEX_HIT / viewport.scale, base.width)
        if (v >= 0) {
          roadDrag.current = {
            id: selRoad.id,
            index: v,
            points: selRoad.points.map((p) => [p[0], p[1]] as RoadPoint),
            moved: false,
          }
          g.mode = 'vertex'
          return
        }
      }
    }

    const wantsLasso = armed && areaTool && temTinta

    if (wantsLasso) {
      g.mode = 'lasso'
      lassoRef.current = [toImage(event.clientX, event.clientY)]
      return
    }

    if (armed && strokeTool && temTinta) {
      g.mode = 'paint'
      const point = toImage(event.clientX, event.clientY)
      const journal = new Journal()
      const dirty = acrossSeam(point.x - brushSize, point.x + brushSize, (dx) =>
        stampDisc(activeLayer, base, point.x + dx, point.y, brushSize, paintValue, allowed, journal, keep),
      )
      if (dirty) paintDirty(dirty)
      strokeRef.current = { journal, last: point, dirty }
      return
    }

    // Qualquer outro clique (e os botoes do meio e direito) arrasta o mapa.
    g.mode = 'pan'
    g.moved = false
    g.startX = event.clientX
    g.startY = event.clientY
    g.originX = viewport.x
    g.originY = viewport.y
  }

  /** O que o clique selecionaria aqui: e isso que o mouse levanta. */
  /**
   * O mar se escolhe pelo nome: a agua e o fundo de tudo, e clicar nela
   * (para desmarcar, ou errando a costa) nao pode abrir o oceano inteiro.
   * Com os nomes escondidos, vale a agua mesmo -- senao nao haveria como.
   */
  const seaLabelAt = (x: number, y: number): number => {
    const sx = x * viewport.scale + viewport.x
    const sy = y * viewport.scale + viewport.y
    for (const label of labels.countries) {
      if (!seaSlots.has(label.slot)) continue
      const b = label.box
      if (sx >= b.x0 && sx <= b.x1 && sy >= b.y0 && sy <= b.y1) return label.slot
    }
    return 0
  }

  const pickAt = (x: number, y: number): { kind: 'territory' | 'biome'; slot: number } | null => {
    const sea = showLabels ? seaLabelAt(x, y) : 0
    if (sea) return { kind: 'territory', slot: sea }
    const under = slotAt(x, y, territory)
    const slot = showLabels && seaSlots.has(under) ? 0 : under
    const bio = slotAt(x, y, biome)
    if (paintLayer === 'biome' && bio) return { kind: 'biome', slot: bio }
    if (slot) return { kind: 'territory', slot }
    if (bio) return { kind: 'biome', slot: bio }
    return null
  }

  const isSelected = (target: { kind: 'territory' | 'biome'; slot: number }) =>
    selection?.kind === target.kind && selection.slot === target.slot

  // Selecionou o que estava levantado (clique ou lista): ele desce na hora.
  useEffect(() => {
    if (selection?.kind !== 'territory' && selection?.kind !== 'biome') return
    if (lifts.current.get(selection.kind + ':' + selection.slot)?.up) liftTo(null)
  }, [selection, liftTo])

  const onPointerMove = (event: React.PointerEvent) => {
    const g = gesture.current
    const point = toImage(event.clientX, event.clientY)
    setCursor(point)
    const hovering = tool === 'select' && !placingPoi && !draggingPoi && (g.mode === 'idle' || (g.mode === 'pan' && !g.moved))
    // O pais ja selecionado fica no chao: o hover e convite a clicar.
    const pick = hovering && !regionMode ? pickAt(point.x, point.y) : null
    // Mar nao levanta (seria o oceano todo subindo): o nome dele acende.
    const sea = pick?.kind === 'territory' && seaSlots.has(pick.slot) ? pick.slot : 0
    if (sea !== hoverSea) setHoverSea(sea)
    liftTo(pick && !sea && !isSelected(pick) ? pick : null)

    if (draggingPoi) {
      onMovePoi(draggingPoi, wrapX(Math.round(point.x), base.width), Math.round(point.y))
      return
    }

    if (g.mode === 'vertex' && roadDrag.current) {
      const drag = roadDrag.current
      const original = roads.find((r) => r.id === drag.id)?.points[drag.index]
      const nx = original ? nearestCopy(point.x, original[0], base.width) : point.x
      drag.points[drag.index] = [Math.round(nx * 100) / 100, Math.round(point.y * 100) / 100]
      drag.moved = true
      bumpFrame((n) => n + 1)
      return
    }

    if (g.mode === 'pan') {
      const dx = event.clientX - g.startX
      const dy = event.clientY - g.startY
      if (!g.moved && Math.hypot(dx, dy) > 4) g.moved = true
      if (g.moved) {
        markBusy()
        setViewport((vp) => ({ ...vp, x: g.originX + dx, y: g.originY + dy }))
      }
      return
    }

    if (g.mode === 'paint' && strokeRef.current) {
      const stroke = strokeRef.current
      const last = stroke.last
      const dirty = acrossSeam(
        Math.min(last.x, point.x) - brushSize,
        Math.max(last.x, point.x) + brushSize,
        (dx) =>
          stampStroke(
            activeLayer,
            base,
            last.x + dx,
            last.y,
            point.x + dx,
            point.y,
            brushSize,
            paintValue,
            allowed,
            stroke.journal,
            keep,
          ),
      )
      stroke.last = point
      if (dirty) {
        stroke.dirty = unionRect(stroke.dirty, dirty)
        paintDirty(dirty)
      }
      return
    }

    if (g.mode === 'lasso' && lassoRef.current) {
      const path = lassoRef.current
      const last = path[path.length - 1]
      // Um ponto a cada ~2px de tela: suave o bastante sem encher o caminho
      // de pontos praticamente repetidos.
      if (Math.hypot(point.x - last.x, point.y - last.y) >= 2 / viewport.scale) {
        path.push(point)
      }
      return
    }

  }

  const onPointerUp = (event: React.PointerEvent) => {
    const g = gesture.current

    if (draggingPoi) {
      setDraggingPoi(null)
      g.mode = 'idle'
      return
    }

    if (g.mode === 'vertex') {
      const drag = roadDrag.current
      roadDrag.current = null
      g.mode = 'idle'
      if (drag?.moved) onRoadPoints(drag.id, drag.points)
      return
    }

    if (g.mode === 'paint') {
      const stroke = strokeRef.current
      strokeRef.current = null
      g.mode = 'idle'
      if (stroke && stroke.journal.size > 0) finishStroke(stroke.journal, stroke.dirty)
      return
    }

    if (g.mode === 'lasso') {
      const path = lassoRef.current
      lassoRef.current = null
      g.mode = 'idle'
      if (path && path.length >= 3) {
        const journal = new Journal()
        const xs = path.map((p) => p.x)
        const dirty = acrossSeam(Math.min(...xs), Math.max(...xs), (dx) =>
          fillPolygon(
            activeLayer,
            base,
            dx ? path.map((p) => ({ x: p.x + dx, y: p.y })) : path,
            paintValue,
            allowed,
            journal,
            keep,
          ),
        )
        if (dirty) {
          paintDirty(dirty)
          finishStroke(journal, dirty)
        }
      }
      return
    }

    const fromPoi = g.fromPoi
    g.fromPoi = false
    if (g.mode === 'pan' && !g.moved && event.button === 0 && !fromPoi) {
      const { x, y } = toImage(event.clientX, event.clientY)
      if (placingPoi) {
        onPlacePoi(wrapX(Math.round(x), base.width), Math.round(y))
      } else if (tool === 'move') {
        // Mover e so navegacao: um clique nao abre nem altera nada.
      } else if (tool === 'road') {
        addRoadPoint(x, y, event.clientX, event.clientY)
      } else if (tool === 'bucket' && temTinta) {
        const journal = new Journal()
        // Regiao: o balde pega o pais (ou a agua) clicado inteiro, ilhas
        // incluidas. Fora de qualquer territorio, a massa de terra, como sempre.
        const owner = isRegionLayer(targetLayer) ? slotAt(x, y, territory) : 0
        const dirty = owner
          ? fillSlot(activeLayer, territory, base.width, owner, paintValue, journal, keep)
          : bucketFill(
              activeLayer,
              base,
              wrapX(x, base.width),
              y,
              paintValue,
              allowed,
              journal,
              keep,
            )
        if (dirty) {
          paintDirty(dirty)
          finishStroke(journal, dirty)
        }
      } else {
        const road = roadAt(x, y)
        if (road) onSelect({ kind: 'road', id: road })
        else if (regionMode) {
          const slot = slotAt(x, y, regionLayers[regionLevel])
          onSelect(slot ? { kind: 'region', level: regionLevel, slot } : pickAt(x, y))
        } else onSelect(pickAt(x, y))
      }
    }
    g.mode = 'idle'
  }

  /* --------------------------------------------------------------- overlay */
  const hovered = useMemo(() => {
    if (!cursor) return null
    const px = Math.floor(wrapX(cursor.x, base.width))
    const py = Math.floor(cursor.y)
    if (py < 0 || py >= base.height) return null
    const t = world.territories.find((e) => e.slot === slotAt(cursor.x, cursor.y, territory))
    const b = world.biomes.find((e) => e.slot === slotAt(cursor.x, cursor.y, biome))
    const code = base.terrain[py * base.width + px]
    const m = materials.find((x) => x.code === code)
    // Com leitura extra (modo Relevo), ela vem primeiro, e so o dono ao lado.
    const extra = hoverInfo?.(px, py) ?? null
    // Fora dele, altitude e clima entram no lugar do material ("Terra", "Mar").
    const here = extra ? null : (hoverClimate?.(px, py) ?? m?.name)
    const parts = (extra ? [extra, t?.name] : [t?.name, b?.name, here]).filter(Boolean)
    // Na visao Regioes, a regiao (do nivel em uso) vem primeiro.
    if (regionMode) {
      const slot = slotAt(cursor.x, cursor.y, regionLayers[regionLevel])
      const r = slot ? regions.find((e) => e.level === regionLevel && e.slot === slot) : undefined
      if (r) parts.unshift(r.name)
    }
    return parts.length > 0 ? parts.join(' · ') : null
  }, [cursor, slotAt, territory, biome, world, base, materials, hoverInfo, hoverClimate, regionMode, regionLayers, regionLevel, regions])

  /**
   * Quantos niveis de ponto aparecem neste zoom (ver POI_TIER_ZOOM). Pondo ou
   * arrastando um ponto, todos: e preciso ver onde estao os outros.
   */
  const zoomRel = viewport.scale / fitScale
  const tiersShown =
    placingPoi || draggingPoi ? 3 : poiTiersAt(zoomRel)
  const selectedPoi = selection?.kind === 'poi' ? selection.id : null
  const visiblePois = useMemo(
    () =>
      showPois
        ? world.pois.filter(
            (p) =>
              visiblePoiTypes.has(p.type) &&
              (p.id === selectedPoi || POI_TYPES[p.type].tier <= tiersShown),
          )
        : [],
    [world.pois, visiblePoiTypes, showPois, selectedPoi, tiersShown],
  )

  /** Cada ponto em cada copia do mapa que aparece na tela (o mapa da a volta). */
  const poiCopies = useMemo(() => {
    const span = base.width * viewport.scale
    const out: { key: string; poi: Poi; shift: number; sx: number; sy: number }[] = []
    for (const k of visibleCopies(viewport.x, span, size.w)) {
      for (const poi of visiblePois) {
        const sx = (poi.x + k * base.width) * viewport.scale + viewport.x
        const sy = poi.y * viewport.scale + viewport.y
        if (sx < -200 || sx > size.w + 200) continue
        out.push({ key: poi.id + '@' + k, poi, shift: k * base.width, sx, sy })
      }
    }
    return out
  }, [visiblePois, viewport, size.w, base.width])

  /** Pontos que se encostam na tela: fica o mais importante, com "+N". */
  const clutter = useMemo(
    () =>
      declutterPois(
        poiCopies.map(({ key, poi, sx, sy }) => ({
          id: key,
          x: sx,
          y: sy,
          half: poi.id === selectedPoi ? PIN_HALF : POI_TYPES[poi.type].size / 2,
          rank: poiRank(poi.type),
          selected: poi.id === selectedPoi,
        })),
      ),
    [poiCopies, selectedPoi],
  )
  const shownPois = useMemo(() => poiCopies.filter((c) => clutter.kept.has(c.key)), [poiCopies, clutter])
  const copyByKey = useMemo(() => new Map(poiCopies.map((c) => [c.key, c])), [poiCopies])

  /**
   * O "+N": aproxima ate os pontos do grupo se separarem (e o nivel de cada
   * um aparecer), centrado neles.
   */
  const spreadGroup = (key: string) => {
    const group = [key, ...(clutter.hidden.get(key) ?? [])].flatMap((k) => copyByKey.get(k) ?? [])
    if (group.length < 2) return
    const at = group.map(({ poi, shift }) => ({ x: poi.x + shift, y: poi.y, poi }))
    let scale = viewport.scale * 1.5
    for (let i = 0; i < at.length; i++) {
      const tier = POI_TYPES[at[i]!.poi.type].tier
      scale = Math.max(scale, fitScale * POI_TIER_ZOOM[tier - 1])
      for (let j = i + 1; j < at.length; j++) {
        const a = at[i]!
        const b = at[j]!
        const apart = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
        const need = (POI_TYPES[a.poi.type].size + POI_TYPES[b.poi.type].size) / 2 + 1
        scale = Math.max(scale, apart > 0 ? need / apart : MAX_SCALE)
      }
    }
    scale = Math.min(scale, MAX_SCALE)
    const cx = at.reduce((sum, p) => sum + p.x, 0) / at.length
    const cy = at.reduce((sum, p) => sum + p.y, 0) / at.length
    animateTo({ scale, x: size.w / 2 - cx * scale, y: size.h / 2 - cy * scale })
  }

  const poiHover = useMentionHover(props.mentionEnv)

  /**
   * De longe, rios e lagoas nao sao desenhados nem nomeados: o mapa inteiro
   * nao paga um contorno por fiapo. O selecionado (ou o pais em volta) aparece.
   */
  const far = viewport.scale < DETAIL_SCALE
  const selectedSlot = selection?.kind === 'territory' ? selection.slot : null
  const hiddenSlots = useMemo(
    () => hiddenWater(props.detailWater, far ? 0 : DETAIL_SCALE, selectedSlot),
    [props.detailWater, far, selectedSlot],
  )
  /**
   * Dos escondidos, rio e lagoa dentro de um pais so: tapados com a cor dele
   * (ou do chao, na visao de biomas). Rio entre dois paises e fronteira: fica.
   */
  const coverSlots = useMemo(() => {
    if (!hiddenSlots) return null
    const bySlot = new Map(world.territories.map((t) => [t.slot, t]))
    const land = materials.find((m) => m.phase === 'solid')?.color ?? '#888888'
    const out = new Map<number, string>()
    for (const slot of hiddenSlots) {
      const t = bySlot.get(slot)
      if (!t || (t.hydro !== 'rio' && t.hydro !== 'lagoa')) continue
      const countries = [...(props.detailWater?.get(slot) ?? [])]
        .map((s) => bySlot.get(s))
        .filter((n) => n?.kind === 'country')
      if (countries.length !== 1) continue
      out.set(slot, view.mode === 'biomas' ? land : countries[0]!.color)
    }
    return out
  }, [hiddenSlots, world.territories, materials, props.detailWater, view.mode])

  /** Nomes de paises e de pontos, ja sem se atropelar (ver layoutLabels). */
  const labels = useMemo(() => {
    const ctx = measurer()
    const empty = { countries: [], poiSides: new Map<string, PoiSide>() }
    if (!ctx || !size.w) return empty
    // Na visao Regioes, os nomes sao os das regioes do nivel, em maiusculas.
    const regionStats = regionInfo[regionLevel].stats
    const countries = regionMode
      ? showLabels
        ? regions.flatMap((r) => {
            const stats = r.level === regionLevel ? regionStats.get(r.slot) : undefined
            if (!stats) return []
            return [
              {
                slot: r.slot,
                name: r.name.toLocaleUpperCase('pt-BR'),
                sea: false,
                anchor: r.labelPos ?? stats.anchor,
                area: stats.area,
                span: r.labelPos ? 0 : stats.span,
                selected: selection?.kind === 'region' && selection.slot === r.slot,
              },
            ]
          })
        : []
      : showLabels
      ? world.territories.flatMap((entity) => {
          const stats = territoryStats.get(entity.slot)
          if (!stats || hiddenSlots?.has(entity.slot)) return []
          return [
            {
              slot: entity.slot,
              name: entity.name,
              sea: entity.kind !== 'country',
              anchor: entity.labelPos ?? stats.anchor,
              area: stats.area,
              // Rotulo posto a mao: a largura medida no ponto automatico nao vale.
              span: entity.labelPos ? 0 : stats.span,
              selected: selection?.kind === 'territory' && selection.slot === entity.slot,
            },
          ]
        })
      : []
    const pois = shownPois.map(({ key, poi, sx, sy }) => ({
      id: key,
      name: poi.name,
      x: sx,
      y: sy,
      rank: poiRank(poi.type),
      selected: poi.id === selectedPoi,
      half: poi.id === selectedPoi ? PIN_HALF : POI_TYPES[poi.type].size / 2,
      capital: poi.type === 'capital',
      badge: clutter.hidden.has(key),
    }))
    return layoutLabels(
      countries,
      pois,
      { ...viewport, w: size.w, h: size.h, mapWidth: base.width, wrap: true },
      (text, px, sea, tracking) => {
        ctx.font = labelFont(px, sea)
        ctx.letterSpacing = tracking + 'px'
        return ctx.measureText(text).width
      },
      (text, capital) => {
        ctx.font = capital ? POI_CAPITAL_FONT : POI_NAME_FONT
        ctx.letterSpacing = capital ? '0.2px' : '0px'
        return ctx.measureText(text).width
      },
    )
  }, [showLabels, world.territories, territoryStats, shownPois, clutter, viewport, size, selection, selectedPoi, base.width, hiddenSlots, regionMode, regionLevel, regionInfo, regions])

  const cursorStyle =
    placingPoi || areaTool || tool === 'road'
      ? 'crosshair'
      : strokeTool && temTinta
        ? 'none'
      : tool === 'bucket'
        ? 'cell'
        : tool === 'select'
          ? cursor && !draggingPoi && pickAt(cursor.x, cursor.y)
            ? 'pointer'
            : 'default'
          : 'grab'

  return (
    <div
      ref={containerRef}
      className="map"
      style={{ cursor: cursorStyle }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => {
        setCursor(null)
        setHoverSea(0)
        liftTo(null)
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas ref={canvasRef} style={{ width: size.w, height: size.h }} />

      <div className="map-overlay" onMouseOver={poiHover.onMouseOver} onMouseOut={poiHover.onMouseOut}>
        {shownPois.map(({ key, poi, shift }) => (
          <PoiMarker
            key={key}
            poi={poi}
            shift={shift}
            viewport={viewport}
            selected={poi.id === selectedPoi}
            nameSide={labels.poiSides.get(key) ?? null}
            more={(clutter.hidden.get(key) ?? []).flatMap((k) => copyByKey.get(k)?.poi.name ?? [])}
            onMore={() => spreadGroup(key)}
            onPress={(event) => {
              onSelect({ kind: 'poi', id: poi.id })
              if (canMovePoi) {
                event.stopPropagation()
                setDraggingPoi(poi.id)
              } else {
                // O evento segue para o mapa, que navega se a mao arrastar.
                gesture.current.fromPoi = true
              }
            }}
          />
        ))}
        {!draggingPoi && poiHover.card}
      </div>

      {placingPoi ? (
        <div className="map-status map-status--action">
          Clique para posicionar: {POI_TYPES[placingPoi].label} (Esc cancela)
        </div>
      ) : tool === 'road' ? (
        <div className="map-status map-status--action">
          {roadDraft.length === 0
            ? 'Estrada: clique onde ela começa (gruda num ponto do mapa perto)'
            : roadDraft.length + (roadDraft.length === 1 ? ' ponto' : ' pontos') +
              ' · Enter ou duplo clique termina · Backspace desfaz · Esc cancela'}
        </div>
      ) : (
        hovered && <div className="map-status">{hovered}</div>
      )}
      <div className="map-scale">{Math.round(viewport.scale * 100)}%</div>
    </div>
  )
})

interface PoiMarkerProps {
  poi: Poi
  /** Em que copia do mapa: deslocamento em pixels do mapa (k vezes a largura). */
  shift: number
  viewport: Viewport
  selected: boolean
  /** De que lado do simbolo vai o nome; null = sem nome (falta espaco). */
  nameSide: PoiSide
  /** Os nomes dos pontos escondidos atras deste (encostados na tela). */
  more: string[]
  onMore: () => void
  onPress: (event: React.PointerEvent) => void
}

function PoiMarker({ poi, shift, viewport, selected, nameSide, more, onMore, onPress }: PoiMarkerProps) {
  const info = POI_TYPES[poi.type]
  const capital = poi.type === 'capital'
  // A previa (useMentionHover) reconhece o ponto por estes atributos.
  const mention = { 'data-mention': '', 'data-kind': 'p', 'data-id': poi.id, 'data-label': poi.name }
  return (
    <div
      className={'poi' + (selected ? ' is-selected' : '') + (capital ? ' poi--capital' : '')}
      style={{
        left: (poi.x + shift) * viewport.scale + viewport.x,
        top: poi.y * viewport.scale + viewport.y,
      }}
      onPointerDown={onPress}
    >
      {selected ? (
        <span className="poi-pin" style={{ background: info.color }} {...mention}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {info.glyph}
          </svg>
        </span>
      ) : (
        <span className="poi-symbol" {...mention}>
          <PoiMark type={poi.type} />
        </span>
      )}
      {more.length > 0 && (
        <button
          type="button"
          className="poi-count"
          title={'Também aqui: ' + more.join(', ') + ' (clique para aproximar)'}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            onMore()
          }}
        >
          +{more.length}
        </button>
      )}
      {nameSide && (
        <span
          className={'poi-name poi-name--' + nameSide + (capital ? ' poi-name--capital' : '')}
          {...mention}
        >
          {poi.name}
        </span>
      )}
    </div>
  )
}

/** Latitudes marcadas pelas guias, em graus (as negativas espelham). */
const GUIDE_LATS = [30, 60, 75]
/** Onde comeca o sombreado polar. */
const POLAR_FROM = 60

/**
 * Guias de distorcao, em espaco de tela. O mapa e equirretangular: cada linha
 * vira um circulo de latitude, e perto dos polos o desenho e espremido na
 * horizontal por 1/cos(lat) quando vai para a esfera. As faixas escurecem
 * onde isso pesa, e cada linha diz o quanto.
 */
function drawLatitudeGuides(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  ox: number,
  oy: number,
  screenW: number,
): void {
  const yOf = (lat: number) => oy + ((90 - lat) / 180) * h
  const left = Math.max(ox, 0)
  const right = Math.min(ox + w, screenW)
  if (right <= left) return
  ctx.save()

  // Faixas polares: transparente em 60 graus, escura no polo.
  for (const sign of [1, -1]) {
    const from = yOf(sign * POLAR_FROM)
    const pole = yOf(sign * 90)
    const gradient = ctx.createLinearGradient(0, from, 0, pole)
    gradient.addColorStop(0, 'rgba(8, 14, 28, 0)')
    gradient.addColorStop(1, 'rgba(8, 14, 28, 0.5)')
    ctx.fillStyle = gradient
    ctx.fillRect(left, Math.min(from, pole), right - left, Math.abs(pole - from))
  }

  ctx.lineWidth = 1
  ctx.font = '600 11px Inter, Segoe UI, sans-serif'
  ctx.textBaseline = 'bottom'
  ctx.textAlign = 'left'
  const line = (lat: number, label: string, dashed: boolean) => {
    const y = Math.round(yOf(lat)) + 0.5
    ctx.setLineDash(dashed ? [6, 5] : [])
    ctx.strokeStyle = 'rgba(255, 244, 214, 0.55)'
    ctx.beginPath()
    ctx.moveTo(left, y)
    ctx.lineTo(right, y)
    ctx.stroke()
    const tx = left + 8
    const ty = lat >= 0 ? y - 3 : y + 14
    ctx.lineWidth = 3
    ctx.strokeStyle = 'rgba(8, 14, 28, 0.75)'
    ctx.strokeText(label, tx, ty)
    ctx.fillStyle = '#fff4d6'
    ctx.fillText(label, tx, ty)
    ctx.lineWidth = 1
  }
  line(0, 'Equador', false)
  for (const lat of GUIDE_LATS) {
    const stretch = 1 / Math.cos((lat * Math.PI) / 180)
    const factor = stretch.toFixed(1).replace('.', ',').replace(',0', '')
    for (const sign of [1, -1]) {
      line(
        sign * lat,
        lat + '°' + (sign > 0 ? 'N' : 'S') + ' · no globo, ' + factor + '× mais estreito',
        true,
      )
    }
  }
  ctx.restore()
}

