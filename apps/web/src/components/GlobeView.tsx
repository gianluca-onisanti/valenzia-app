import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  PHASE_BIT,
  dayHours,
  massKg,
  orbitalPeriodHours,
  type BodyMeta,
  type BodySummary,
  type BodyTreeNode,
  type RingSpec,
} from '@valenzia/shared'
import type { CutMode, Poi, Rect, Tool, World } from '../types'
import { bucketFill, type MapBase } from '../lib/layers'
import {
  clampLat,
  lonLatOf,
  projectPoint,
  renderGlobe,
  type Rotation,
  type Sphere,
  type Texture,
  unproject,
} from '../lib/globe'
import {
  fillScreenMask,
  lassoMask,
  stampSphericalDisc,
  stampSphericalStroke,
} from '../lib/spherePaint'
import type { PaintSession, SlotStats } from './MapView'
import { labelFont, layoutLabels, type CountryLabelIn, type PoiLabelIn } from '../lib/labels'
import { gestureOf } from '../lib/tools'
import { drawRingHalf, ringStops, type RingStop } from '../lib/rings'
import { LineSet, strokeLineSet, toSphere } from '../lib/globeLines'
import { GlobeRenderer, isWet, moistureGrid, type GlobeBody } from '../lib/globeGL'
import { coastAlpha } from '../lib/vectorPaint'
import type { Loop } from '../lib/trace'
import { api } from '../lib/api'
import { companionTexture, type CompanionTexture } from '../lib/companionTexture'
import { POI_TYPES, PoiMark, poiTiersAt } from '../lib/poiTypes'
import { SystemChart } from './SystemChart'

interface GlobeViewProps {
  /** O corpo em foco: tamanho, aneis, a quem orbita. */
  body: BodyMeta
  base: MapBase
  world: World
  /**
   * Monta a pele do globo: so as cores, sem linha nenhuma. `vector: false`
   * quer dizer que os contornos ainda estavam sendo tracados e veio o raster
   * provisorio: o globo pede de novo ate vir a versao vetorial.
   */
  makeTexture: () => { canvas: HTMLCanvasElement; vector: boolean } | null
  /** Costa e fronteiras em vetor (null enquanto o mapa ainda as traca). */
  makeLines: () => GlobeLines | null
  /** Pontos a mostrar; vazio esconde todos. */
  pois: Poi[]
  /** O ponto selecionado: aparece em qualquer zoom. */
  selectedPoi: string | null
  /** Onde vai o nome de cada pais (o mesmo do mapa plano). */
  territoryStats: Map<number, SlotStats>
  /** O botao Nomes do mapa: vale tambem no globo. */
  showLabels: boolean
  /** O pais selecionado: o nome dele nunca some por falta de espaco. */
  selectedSlot: number | null
  onSelectPoi: (id: string) => void
  /** O que mostrar com o mouse sobre um pixel do mapa: dono, bioma, altitude, clima. */
  hoverInfo?: (x: number, y: number) => string | null
  /** Clique num corpo do ceu: abre o globo dele. */
  onOpenBody: (id: string) => void
  onClose: () => void
  /** Muda quando a textura do mapa foi repintada (visao, cores, pintura). */
  version: string
  /** Modo de edicao (o mesmo do mapa): o globo pinta nos mesmos arrays. */
  editing: boolean
  tool: Tool
  /** Cortar: area (laco) ou racha (traco). */
  cutMode: CutMode
  /** Raio do pincel em pixels do mapa: no globo, o mesmo chao no equador. */
  brushSize: number
  /** A tinta apaga de verdade (no terreno nao existe apagar). */
  erasing: boolean
  /** Abre uma pincelada na camada armada (null sem tinta). */
  beginStroke: () => PaintSession | null
  /** Ouve as repinturas do mapa: pintura, desfazer, arrumacao. */
  subscribeRepaint: (listener: (rect: Rect | null) => void) => () => void
  /** Compoe um retangulo (ou o mapa todo) na pele de edicao, sem linhas. */
  composeRaster: (out: Uint8ClampedArray, rect: Rect | null) => void
  /** Muda quando a pele de edicao precisa ser refeita inteira (visao, cores). */
  rasterKey: string
}

/** Ferramentas que pintam arrastando; o balde pinta no clique, e o resto gira. */
const PAINT_TOOLS: Tool[] = ['brush', 'lasso', 'cut']

/** Os contornos do mapa plano que o globo risca por cima da pele. */
export interface GlobeLines {
  coast: Loop[]
  borders: { loops: Loop[]; color: string }[]
}

/** Intervalo e limite das tentativas de pegar a versao vetorial do mapa. */
const RETRY_MS = 400
const MAX_RETRIES = 50

/** Espessura das linhas, em pixels de tela: nao muda com o zoom. */
const COAST_WIDTH = 1.4
const BORDER_WIDTH = 1.2
const MIN_R = 60
/**
 * Os nomes dos paises so aparecem com o globo aproximado: raio a partir de
 * NAMES_ZOOM vezes o lado menor do palco (o enquadramento inicial e 0,42),
 * surgindo aos poucos ate NAMES_ZOOM + NAMES_FADE.
 */
const NAMES_ZOOM = 0.45
/** O zoom do enquadramento inicial: a base dos niveis de ponto (POI_TIER_ZOOM). */
const GLOBE_FIT = 0.42
const NAMES_FADE = 0.1
/** Pais menor que isto na tela (lado de um quadrado equivalente) fica sem nome. */
const NAME_MIN_SIDE = 30
/** Perto da borda do disco o pais fica de lado, achatado: sem nome. */
const NAME_MIN_FACING = 0.3
const MAX_R = 1400
/**
 * O giro de um dia de 24 h: uma volta a cada ~16 segundos. A escala de tempo
 * do globo inteiro sai daqui -- uma hora do mundo dura HOUR_MS na tela --,
 * e o dia de cada corpo e o mes de cada lua andam nela.
 */
const SPIN = 0.0004
const HOUR_MS = (Math.PI * 2) / SPIN / 24
/** Dia muito longo ou muito curto nao vira parado nem borrao: 0,1x a 8x o de 24 h. */
const SPIN_MIN = 0.1
const SPIN_MAX = 8
/** Uma volta em torno do planeta leva de 6 s a 4 min na tela, qualquer que seja o mes. */
const MONTH_MIN_MS = 6_000
const MONTH_MAX_MS = 240_000
/** Raio maximo, em pixels, de um vizinho desenhado na placa: maior que isso, a imagem e esticada. */
const SKY_MAX = 1000
/** Lua sem distancia (orbita de enfeite): a mais proxima da uma volta a cada ~30 segundos. */
const ORBIT = 0.00021
/**
 * Vista de uma lua, o ceu anda 5x mais devagar: o planeta enorme nao sai de
 * quadro em poucos segundos. O giro da propria lua acompanha, para a lua
 * travada continuar com o planeta parado no mesmo ponto do ceu dela.
 */
const MOON_VIEW_PACE = 0.2

const rad = (deg: number) => (deg * Math.PI) / 180

/**
 * Um corpo do sistema, no seu lugar da disposicao comum. A disposicao e uma
 * so, medida em raios do planeta (o planeta tem tamanho 1, no centro), e nao
 * depende de quem esta em foco: trocar de foco so muda o centro da camera e o
 * zoom. Assim, a lua vista do planeta e o planeta visto da lua guardam
 * exatamente a mesma proporcao de tamanho e de distancia.
 */
interface Member {
  body: BodySummary
  /** Raio aparente, em raios do planeta. */
  size: number
  /** Raio da orbita em volta do planeta, em raios do planeta (0 = o planeta). */
  orbit: number
  phase: number
  speed: number
  /**
   * O giro do corpo em torno do proprio eixo, em radianos de longitude por ms
   * do relogio das orbitas, com sinal (negativo e o sentido da Terra). A lua
   * travada gira junto com a orbita: mostra sempre a mesma face ao planeta.
   */
  spin: number
  stops: RingStop[] | null
}

interface Companion extends Member {
  texture: CompanionTexture
}

/**
 * Tamanho aparente de uma lua, relativo ao planeta. A escala real nao cabe
 * na tela (a Lua vista da Terra ficaria a 60 raios de distancia), entao as
 * distancias sao de mentira e os tamanhos sao comprimidos -- grande continua
 * maior que pequeno, mas um satelite minusculo ainda aparece como um ponto.
 */
function apparentSize(ratio: number): number {
  return Math.min(3, Math.max(0.05, Math.pow(ratio, 0.8)))
}

/** O giro de um dia de `hours` horas, em rad/ms, com sinal pelo sentido. */
function spinRate(hours: number | null, retrograde: boolean): number {
  const factor = hours ? Math.min(SPIN_MAX, Math.max(SPIN_MIN, 24 / hours)) : 1
  return (retrograde ? 1 : -1) * SPIN * factor
}

/** A velocidade angular de um mes de `hours` horas, em rad/ms, dentro dos limites da tela. */
function monthRate(hours: number): number {
  const ms = Math.min(MONTH_MAX_MS, Math.max(MONTH_MIN_MS, hours * HOUR_MS))
  return (Math.PI * 2) / ms
}

/**
 * O sistema inteiro: o planeta no centro e as luas em fila, pertinho e sem
 * encostar, da mais perto para a mais longe (a ordem do atlas). As distancias
 * de verdade ficam para o esquema plano (SystemChart); aqui cada lua com
 * distancia so anda no mes dela.
 */
function systemLayout(planet: BodySummary, moons: BodySummary[]): Member[] {
  const members: Member[] = [
    {
      body: planet,
      size: 1,
      orbit: 0,
      phase: 0,
      speed: 0,
      spin: spinRate(dayHours(planet), planet.retrograde ?? false),
      stops: planet.rings ? ringStops(planet.rings) : null,
    },
  ]
  const planetKg = massKg(planet.radiusKm)
  let edge = Math.max(1, planet.rings?.outer ?? 0) + 0.9
  moons.forEach((body, k) => {
    const size = apparentSize(body.radiusKm / planet.radiusKm)
    const reach = size * Math.max(1, body.rings?.outer ?? 0)
    const orbit = edge + reach
    edge = orbit + reach + 0.6
    const speed = body.orbitKm
      ? monthRate(orbitalPeriodHours(planetKg, massKg(body.radiusKm), body.orbitKm))
      : ORBIT / (1 + k * 0.55)
    // Travada (sem dia escolhido): gira junto com a orbita, no mesmo sentido.
    const spin = body.rotationHours
      ? spinRate(body.rotationHours, body.retrograde ?? false)
      : -speed
    members.push({
      body,
      size,
      orbit,
      // Fases espalhadas pelo angulo de ouro: ninguem nasce em cima de ninguem.
      phase: k * 2.39996 + 0.6,
      speed,
      spin,
      stops: body.rings ? ringStops(body.rings) : null,
    })
  })
  return members
}

/** Onde o membro esta no plano do equador do planeta: [x, profundidade]. */
function positionOf(m: Member, t: number): [number, number] {
  if (!m.orbit) return [0, 0]
  const a = m.phase + m.speed * t
  return [m.orbit * Math.sin(a), m.orbit * Math.cos(a)]
}

/**
 * Onde cai na tela (relativo ao centro do foco) um ponto do plano do equador
 * do planeta, a (rx, rz) do foco: gira pela camera, achata pela inclinacao do
 * olhar e tomba com o eixo do planeta. A mesma conta serve ao desenho e ao
 * enquadramento.
 */
function screenOffset(
  rx: number,
  rz: number,
  cam: number,
  sinLat: number,
  roll: number,
  unit: number,
): [number, number] {
  const sx = rx * Math.cos(cam) - rz * Math.sin(cam)
  const sz = rz * Math.cos(cam) + rx * Math.sin(cam)
  const ox = sx * unit
  const oy = sz * sinLat * unit
  return [ox * Math.cos(roll) - oy * Math.sin(roll), ox * Math.sin(roll) + oy * Math.cos(roll)]
}

/** Quantos raios do foco o sistema pode ocupar para cada lado. */
function extentFrom(focus: Member, others: Member[]): number {
  let extent = Math.max(1, focus.body.rings?.outer ?? 0)
  for (const o of others) {
    const reach = o.size * Math.max(1, o.body.rings?.outer ?? 0)
    extent = Math.max(extent, (o.orbit + focus.orbit + reach) / focus.size)
  }
  return extent
}


export function GlobeView(props: GlobeViewProps) {
  const { base, body } = props
  const hostRef = useRef<HTMLDivElement>(null)
  /** Atras da esfera: as luas do outro lado da orbita e a metade de tras dos aneis. */
  const backRef = useRef<HTMLCanvasElement>(null)
  /** Na frente: costa, fronteiras, aneis, luas do lado de ca, pincel e laco. */
  const canvasRef = useRef<HTMLCanvasElement>(null)
  /** Onde entra o canvas da placa de video, entre os dois. */
  const glHostRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  /**
   * Para onde o globo esta virado. Fica num ref, e nao no estado: o giro anda
   * a cada quadro, e re-renderizar o componente a cada passo so para isso
   * era parte do engasgo.
   */
  const rotRef = useRef<Rotation>({ lon: 0, lat: 0.35 })
  const [radius, setRadius] = useState(0)
  const [spinning, setSpinning] = useState(true)
  const spinningRef = useRef(spinning)
  spinningRef.current = spinning
  const [showPois, setShowPois] = useState(true)
  const [showSystem, setShowSystem] = useState(true)
  /** Fronteiras e costa, em vetor por cima da pele: ligadas por padrao. */
  const [showBorders, setShowBorders] = useState(true)
  /**
   * Nuvens: ligadas para ver, desligadas para editar (escondem o que se
   * pinta). Trocar de modo volta ao padrao do modo; o botao vale ate la.
   */
  const [clouds, setClouds] = useState(!props.editing)
  useEffect(() => setClouds(!props.editing), [props.editing])
  const cloudsRef = useRef(clouds)
  cloudsRef.current = clouds
  /** O corpo tem agua que basta para ter nuvem (null = ainda medindo). */
  const [hasWater, setHasWater] = useState<boolean | null>(null)
  /** O planeta, as luas e a textura de cada vizinho, como vieram do atlas. */
  const [source, setSource] = useState<{
    planet: BodyTreeNode
    textures: Map<string, CompanionTexture>
  } | null>(null)
  /** O esquema plano das distancias reais (so com alguma lua com distancia). */
  const [showChart, setShowChart] = useState(false)
  const hasDistances = source?.planet.moons.some((m) => m.orbitKm != null) ?? false
  const system = useMemo(() => {
    if (!source) return null
    const members = systemLayout(source.planet, source.planet.moons)
    const focus = members.find((m) => m.body.id === body.id)
    if (!focus) return null
    const others: Companion[] = []
    for (const m of members) {
      const texture = source.textures.get(m.body.id)
      if (m !== focus && texture) others.push({ ...m, texture })
    }
    return { focus, others }
  }, [source, body.id])
  const companions = useMemo(() => system?.others ?? [], [system])
  /**
   * Para onde a camera olha no sistema. So o arrasto mexe nela: o giro
   * automatico gira o corpo no proprio eixo, sem carregar o ceu junto.
   */
  const camLonRef = useRef(0)
  const camHomeRef = useRef(0)
  const draggingRef = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  /** A pessoa ja girou a camera: o enquadramento automatico nao mexe mais nela. */
  const draggedRef = useRef(false)
  /** A roda do mouse ja mexeu no zoom: o enquadramento automatico para. */
  const zoomedRef = useRef(false)
  /** Enquanto a mao gira, a esfera da CPU (sem placa de video) sai em meia resolucao. */
  const coarseRef = useRef(false)
  /** O texto de longitude e latitude da barra, trocado direto no quadro. */
  const readoutRef = useRef<HTMLSpanElement>(null)
  const hoverRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const node = hostRef.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ w: Math.round(width), h: Math.round(height) })
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  /* ------------------------------------------------- a placa de video */
  /**
   * O desenho da esfera na GPU (ver globeGL). Sem WebGL2 -- ou se a placa
   * cair --, volta para a conta na CPU de sempre, sem nuvens.
   */
  const rendererRef = useRef<GlobeRenderer | null>(null)
  /** O corpo em foco, na placa. */
  const focusBodyRef = useRef<GlobeBody | null>(null)
  /**
   * Os vizinhos do ceu (luas, planeta-mae) num segundo renderizador: cada um
   * e desenhado no canto dele e copiado para a camada certa (atras ou na
   * frente do foco), com as nuvens dele.
   */
  const skyRef = useRef<GlobeRenderer | null>(null)
  const skyBodies = useRef(new Map<string, { body: GlobeBody; texture: CompanionTexture }>())
  const [gpu, setGpu] = useState<boolean | null>(null)
  useLayoutEffect(() => {
    const renderer = GlobeRenderer.create()
    const sky = renderer ? GlobeRenderer.create() : null
    rendererRef.current = renderer
    focusBodyRef.current = renderer?.createBody() ?? null
    skyRef.current = sky
    setGpu(renderer !== null)
    const host = glHostRef.current
    if (renderer && host) host.appendChild(renderer.canvas)
    const bodies = skyBodies.current
    return () => {
      renderer?.canvas.remove()
      renderer?.dispose()
      sky?.dispose()
      bodies.clear()
      rendererRef.current = null
      focusBodyRef.current = null
      skyRef.current = null
    }
  }, [])

  /* ------------------------------------------------------------ vizinhos */
  useEffect(() => {
    let alive = true
    api
      .listBodies()
      .then(async (tree) => {
        const planet = tree.find((p) => p.id === (body.parentId ?? body.id))
        if (!planet) return
        const others = [planet, ...planet.moons].filter((b) => b.id !== body.id)
        if (others.length === planet.moons.length + 1) return
        const textures = await Promise.all(others.map((b) => companionTexture(b)))
        if (!alive) return
        setSource({ planet, textures: new Map(others.map((b, i) => [b.id, textures[i]])) })
      })
      .catch(() => {
        // Sem o atlas, o globo segue sozinho.
      })
    return () => {
      alive = false
    }
  }, [body])

  const visible = useMemo(() => (showSystem ? companions : []), [showSystem, companions])
  /** Algum vizinho a vista tem agua (e portanto nuvens). */
  const skyWet = gpu === true && visible.some((c) => c.texture.moisture !== null)

  // Cada vizinho ganha o seu corpo na placa: a pele e, com agua, as nuvens.
  useEffect(() => {
    const sky = skyRef.current
    if (!sky || !gpu) return
    const map = skyBodies.current
    const keep = new Set(companions.map((c) => c.body.id))
    for (const [id, entry] of map) {
      if (!keep.has(id)) {
        sky.deleteBody(entry.body)
        map.delete(id)
      }
    }
    for (const c of companions) {
      const had = map.get(c.body.id)
      if (had?.texture === c.texture) continue
      if (had) sky.deleteBody(had.body)
      const b = sky.createBody()
      sky.setSurfaceData(b, c.texture.data, c.texture.width, c.texture.height)
      if (c.texture.moisture) sky.setMoisture(b, c.texture.moisture, c.body.radiusKm)
      map.set(c.body.id, { body: b, texture: c.texture })
    }
  }, [companions, gpu])

  // Enquadramento: o globo e, se houver, o sistema inteiro, com folga. Para
  // de se ajustar quando a pessoa mexe no zoom.
  useEffect(() => {
    if (!size.w || !size.h || zoomedRef.current) return
    const extent = system ? extentFrom(system.focus, visible) : 1
    const fit = Math.min(size.w, size.h) * 0.42
    const wide = (size.w * 0.47) / extent
    // O foco nao encolhe demais so para caber o sistema inteiro: o que sobrar
    // sai pela borda (a roda do mouse afasta a camera para ver tudo). Numa
    // lua o piso e menor: o planeta, na escala certa, e bem maior que ela.
    const floor = Math.min(size.w, size.h) * (system?.focus.orbit ? 0.1 : 0.24)
    const next = Math.max(MIN_R, floor, Math.min(fit, wide))
    setRadius(next)

    // Numa lua, o planeta (na escala certa) fica longe e grande. A camera
    // nasce com ele por tras, puxado para o lado so o bastante para o centro
    // dele cair perto da borda da tela: aparece enorme no ceu, sem tampar a
    // lua. Depois que a pessoa arrasta, a camera e dela.
    const focus = system?.focus
    if (focus?.orbit && !draggedRef.current) {
      // Procura, entre 360 angulos de camera, o que poe o centro do planeta
      // mais perto do alto a esquerda da tela -- com a mesma conta do
      // desenho, inclinacao e achatamento inclusos.
      const planet = system?.others.find((o) => o.orbit === 0)
      const roll = rad(planet?.body.axialTilt ?? 0)
      const unit = next / focus.size
      const [fx, fz] = positionOf(focus, 0)
      const want = { x: -size.w * 0.3, y: -size.h * 0.32 }
      let best = 0
      let bestError = Infinity
      for (let i = 0; i < 360; i++) {
        const cam = (i / 360) * Math.PI * 2
        const [x, y] = screenOffset(-fx, -fz, cam, Math.sin(0.35), roll, unit)
        const error = Math.hypot(x - want.x, y - want.y)
        if (error < bestError) {
          bestError = error
          best = cam
        }
      }
      camHomeRef.current = best
      camLonRef.current = best
    }
  }, [size, system, visible])

  /**
   * Editando, o ceu para (as luas nao orbitam) e a cena so e redesenhada
   * quando algo muda: giro, zoom, pincel, laco, tinta, linhas. Cada
   * renderizacao e cada mudanca nos refs da cena marcam isto.
   */
  const dirtyRef = useRef(true)
  dirtyRef.current = true
  /** A esfera da CPU (sem placa de video) precisa ser refeita. */
  const cpuDirtyRef = useRef(true)

  /**
   * A pele sem placa de video: a textura lida em memoria, para a conta na
   * CPU. Com a placa, a pele vai direto do canvas para ela.
   */
  const cpuTexRef = useRef<Texture | null>(null)
  /** Ja ha pele para mostrar (some o "Montando o globo"). */
  const [ready, setReady] = useState(false)
  const { makeTexture } = props
  /**
   * Sobe enquanto o editor ainda esta tracando os contornos: textura e linhas
   * sao pedidas de novo ate virem em vetor. Sem isso, o globo aberto logo
   * depois de uma pincelada ficava para sempre no raster provisorio.
   */
  const [retry, setRetry] = useState(0)
  useEffect(() => setRetry(0), [props.version, showBorders])
  const [pending, setPending] = useState(false)
  useEffect(() => {
    if (!pending) return
    const id = window.setTimeout(() => {
      setPending(false)
      setRetry((n) => n + 1)
    }, RETRY_MS)
    return () => window.clearTimeout(id)
  }, [pending, retry])

  // So a ultima textura vetorial importa: depois dela, novas tentativas nao
  // refazem a pele (so as linhas, se faltarem).
  const vectorDone = useRef('')
  useEffect(() => {
    // Em edicao a pele e o raster ao vivo (ver abaixo); a vetorial volta na saida.
    if (props.editing || gpu === null) return
    const key = props.version + ':' + base.width + 'x' + base.height + ':' + gpu
    if (vectorDone.current === key) return
    const made = makeTexture()
    if (!made) return
    const { canvas: source, vector } = made
    const renderer = rendererRef.current
    const fb = focusBodyRef.current
    if (renderer && fb) {
      renderer.setSurfaceCanvas(fb, source)
    } else {
      const ctx = source.getContext('2d', { willReadFrequently: true })
      if (!ctx) return
      const image = ctx.getImageData(0, 0, source.width, source.height)
      cpuTexRef.current = { data: image.data, width: source.width, height: source.height }
    }
    cpuDirtyRef.current = true
    dirtyRef.current = true
    setReady(true)
    if (vector) vectorDone.current = key
    else if (retry < MAX_RETRIES) setPending(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.version, base.width, base.height, retry, props.editing, gpu])

  /**
   * A pele de edicao: o composto raster no tamanho do mapa, montado uma vez e
   * depois recomposto so no retangulo que cada repintura do mapa avisa. Assim
   * a tinta aparece na esfera enquanto a mao pinta -- refazer a pele vetorial
   * (~16 Mpx) a cada carimbo seria inviavel. Na placa, so as linhas mexidas
   * sobem de novo.
   */
  const { composeRaster, subscribeRepaint } = props
  useEffect(() => {
    if (!props.editing || gpu === null) return
    const data = new Uint8ClampedArray(base.width * base.height * 4)
    composeRaster(data, null)
    const renderer = rendererRef.current
    const fb = focusBodyRef.current
    if (renderer && fb) renderer.setSurfaceData(fb, data, base.width, base.height)
    else cpuTexRef.current = { data, width: base.width, height: base.height }
    cpuDirtyRef.current = true
    dirtyRef.current = true
    setReady(true)
    const off = subscribeRepaint((rect) => {
      composeRaster(data, rect)
      const r = rendererRef.current
      const b = focusBodyRef.current
      if (r && b) {
        if (rect) r.updateSurfaceRows(b, data, base.width, base.height, rect.y0, rect.y1)
        else r.setSurfaceData(b, data, base.width, base.height)
      } else {
        cpuTexRef.current = { data, width: base.width, height: base.height }
      }
      cpuDirtyRef.current = true
      dirtyRef.current = true
    })
    return () => {
      off()
      // Saiu da edicao (ou a pele mudou): a vetorial tem de ser refeita.
      vectorDone.current = ''
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.editing, props.rasterKey, base.width, base.height, gpu])

  /**
   * A umidade para as nuvens: a agua do mapa, borrada. Medida ao abrir e ao
   * sair da edicao (o terreno pode ter mudado), fora do caminho do quadro.
   */
  useEffect(() => {
    if (props.editing || !gpu) return
    let cancelled = false
    const run = () => {
      if (cancelled) return
      const liquid = new Uint8Array(65536)
      for (let code = 0; code < 65536; code++) {
        if (base.phaseBit[code] === PHASE_BIT.liquid) liquid[code] = 1
      }
      const grid = moistureGrid(base.terrain, base.width, base.height, liquid)
      // Menos de ~0,5% de agua: um corpo seco, sem nuvem.
      const wet = isWet(grid)
      setHasWater(wet)
      const fb = focusBodyRef.current
      if (wet && fb) rendererRef.current?.setMoisture(fb, grid, body.radiusKm)
    }
    const idle = window.requestIdleCallback ? window.requestIdleCallback(run, { timeout: 600 }) : null
    const timer = idle === null ? window.setTimeout(run, 60) : 0
    return () => {
      cancelled = true
      if (idle !== null) window.cancelIdleCallback(idle)
      window.clearTimeout(timer)
    }
  }, [props.editing, gpu, base, body.radiusKm])

  /** Costa e fronteiras ja na esfera, com niveis de detalhe pelo zoom. */
  const linesRef = useRef<{ coast: LineSet; borders: { lines: LineSet; color: string }[] } | null>(null)
  const { makeLines } = props
  useEffect(() => {
    dirtyRef.current = true
    if (!showBorders) {
      linesRef.current = null
      return
    }
    const lines = makeLines()
    if (!lines && retry < MAX_RETRIES) setPending(true)
    linesRef.current = lines && {
      coast: new LineSet(toSphere(lines.coast, base.width, base.height), base.width),
      borders: lines.borders.map((b) => ({
        lines: new LineSet(toSphere(b.loops, base.width, base.height), base.width),
        color: b.color,
      })),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showBorders, props.version, makeLines, base.width, base.height, retry])

  const sphere: Sphere = useMemo(
    () => ({ cx: size.w / 2, cy: size.h / 2, r: radius }),
    [size, radius],
  )

  /** Inclinacao do corpo em foco (ao vivo, vem do editor). */
  const focusRoll = rad(body.axialTilt ?? 0)
  /**
   * As luas orbitam no plano do equador do planeta: o sistema tomba com a
   * inclinacao dele. No planeta, e a do proprio foco.
   */
  const systemRoll = body.parentId
    ? rad(companions.find((c) => c.orbit === 0)?.body.axialTilt ?? 0)
    : focusRoll

  // Zoom, tamanho e inclinacao mudam a esfera da CPU.
  useEffect(() => {
    cpuDirtyRef.current = true
  }, [sphere, focusRoll])

  /** Pixels do aparelho por pixel CSS. Na placa, ate 2; na CPU, 1,5 (cada ponto custa conta). */
  const dprRef = useRef(1)
  dprRef.current = Math.min(window.devicePixelRatio || 1, gpu ? 2 : 1.5)

  /* ---------------------------------------------------- a cena, a cada quadro */
  /** A esfera da CPU (sem placa de video), refeita quando o giro muda. */
  const focusRef = useRef<HTMLCanvasElement | null>(null)
  const focusMember = system?.focus ?? null
  const mapWidth = base.width
  const version = props.version
  /** Raio angular do pincel: o mesmo chao que ele cobre no equador do mapa plano. */
  const rho = (props.brushSize * Math.PI * 2) / base.width
  const cutting = props.tool === 'cut'
  /** O laco (ou o corte de area) e o traco (pincel ou racha). */
  const areaTool = gestureOf(props.tool, props.cutMode) === 'area'
  const strokeTool = gestureOf(props.tool, props.cutMode) === 'stroke'
  const showBrush = props.editing && strokeTool
  const brushColor = props.erasing || cutting ? '#ff9b8f' : '#ffe9b0'
  // No sentido normal (anti-horario visto do polo norte, como a Terra) a
  // superficie anda da esquerda para a direita, e a longitude no centro da
  // tela diminui; a retrograda inverte.
  const spinSign = body.retrograde ? 1 : -1
  // O giro do foco: o do lugar dele no sistema (que sabe se a lua e
  // travada); sem o atlas carregado, pelo dia do proprio corpo.
  const focusSpin = focusMember
    ? focusMember.spin * (focusMember.orbit ? MOON_VIEW_PACE : 1)
    : spinRate(dayHours(body), body.retrograde ?? false)
  const pois = showPois ? props.pois : NO_POIS
  /** Os paises com nome, em longitude e latitude: so muda quando o mapa muda. */
  const names = useMemo(() => {
    if (!props.showLabels) return []
    const out: { slot: number; name: string; lon: number; lat: number; area: number; span: number }[] = []
    for (const t of props.world.territories) {
      if (t.kind !== 'country' || !t.name) continue
      const stats = props.territoryStats.get(t.slot)
      if (!stats) continue
      const [x, y] = t.labelPos ?? stats.anchor
      const [lon, lat] = lonLatOf(x, y, base.width, base.height)
      // Rotulo posto a mao: a largura medida no ponto automatico nao vale.
      out.push({ slot: t.slot, name: t.name, lon, lat, area: stats.area, span: t.labelPos ? 0 : stats.span })
    }
    return out
  }, [props.showLabels, props.world.territories, props.territoryStats, base.width, base.height])
  const liveNow = {
    sphere,
    visible,
    rings: body.rings,
    focusMember,
    focusRoll,
    systemRoll,
    mapWidth,
    mapHeight: base.height,
    version,
    rho,
    showBrush,
    cutting,
    editing: props.editing,
    brushColor,
    spinSign,
    focusSpin,
    pois,
    names,
    selectedSlot: props.selectedSlot,
    selectedPoi: props.selectedPoi,
    hasWater: hasWater === true,
    skyWet,
  }
  const live = useRef(liveNow)
  live.current = liveNow
  /** Onde o mouse esta na esfera (lon, lat), para desenhar o pincel. */
  const cursorRef = useRef<[number, number] | null>(null)
  /**
   * Versao do mapa em que a pincelada comecou: ate o editor retracar os
   * contornos (a versao muda), costa e fronteiras velhas nao sao riscadas
   * por cima da tinta nova.
   */
  const linesStaleRef = useRef<string | null>(null)
  const focusStops = useMemo(() => (body.rings ? ringStops(body.rings) : null), [body.rings])
  const focusStopsRef = useRef(focusStops)
  focusStopsRef.current = focusStops
  /** A esfera de cada vizinho, guardada ate mudar de tamanho ou de inclinacao. */
  const spritesRef = useRef(new Map<string, { canvas: HTMLCanvasElement; key: string }>())
  const labelsRef = useRef(new Map<string, HTMLButtonElement>())
  /** Os marcadores de pontos: levados a cada quadro, sem passar pelo React. */
  const poiRefs = useRef(new Map<string, HTMLButtonElement>())
  /** Laco em andamento, em pixels do palco (CSS). */
  const lassoRef = useRef<{ x: number; y: number }[] | null>(null)

  useEffect(() => {
    let raf = 0
    /** O relogio das orbitas: so anda fora da edicao. */
    let clock = 0
    /** O relogio das nuvens, em segundos. */
    let cloudClock = 0
    /** Quanto das nuvens aparece agora: entra e sai suave. */
    let cloudMix = 0
    let last = performance.now()
    let lastCpu = 0
    let cpuCoarse = false
    let lastReadout = ''
    /** Lado do canvas do ceu: so cresce, para nao realocar a cada quadro. */
    let skySize = 256

    /** Teto da esfera de um vizinho: maior que isso, a imagem e esticada. */
    const SPRITE_MAX = 420
    const sprite = (c: Companion, wanted: number, lat: number) => {
      const pr = Math.min(wanted, SPRITE_MAX)
      const roll = rad(c.body.axialTilt ?? 0)
      const key =
        Math.round(pr) + ':' + lat.toFixed(3) + ':' + roll.toFixed(3) + ':' + (coarseRef.current ? 2 : 1)
      const cached = spritesRef.current.get(c.body.id)
      if (cached && cached.key === key) return cached.canvas
      const d = Math.max(2, Math.ceil(pr * 2) + 2)
      const canvas = cached?.canvas ?? document.createElement('canvas')
      canvas.width = d
      canvas.height = d
      const ctx = canvas.getContext('2d')
      if (!ctx) return canvas
      const image = ctx.createImageData(d, d)
      // Travado pela mare: o vizinho mostra sempre a mesma face.
      renderGlobe(
        image,
        c.texture,
        { cx: d / 2, cy: d / 2, r: pr },
        { lon: c.phase, lat },
        coarseRef.current ? 2 : 1,
        roll,
      )
      ctx.putImageData(image, 0, 0)
      spritesRef.current.set(c.body.id, { canvas, key })
      return canvas
    }

    const ring = (
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      r: number,
      spec: RingSpec | null,
      stops: RingStop[] | null,
      sinLat: number,
      half: 'back' | 'front',
      roll: number,
    ) => {
      if (spec && stops) drawRingHalf(ctx, x, y, r, spec, sinLat, half, stops, roll)
    }

    /**
     * A esfera na CPU, para quando nao ha placa de video: no maximo ~25 vezes
     * por segundo, em meia resolucao enquanto gira, cheia quando para.
     */
    const cpuFocus = (now: number, w: number, h: number, dpr: number) => {
      const tex = cpuTexRef.current
      if (!tex) return null
      const moving = spinningRef.current || coarseRef.current
      const fresh = cpuDirtyRef.current || (!moving && cpuCoarse)
      if (focusRef.current && (!fresh || now - lastCpu < 40)) return focusRef.current
      cpuDirtyRef.current = false
      lastCpu = now
      cpuCoarse = moving
      const scale = moving ? 0.5 : 1
      const cw = Math.max(1, Math.round(w * scale))
      const ch = Math.max(1, Math.round(h * scale))
      const canvas = focusRef.current ?? document.createElement('canvas')
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw
        canvas.height = ch
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      const image = ctx.createImageData(cw, ch)
      const sp = live.current.sphere
      const k = dpr * scale
      renderGlobe(
        image,
        tex,
        { cx: sp.cx * k, cy: sp.cy * k, r: sp.r * k },
        rotRef.current,
        1,
        live.current.focusRoll,
      )
      ctx.putImageData(image, 0, 0)
      focusRef.current = canvas
      return canvas
    }

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw)
      // Um quadro perdido (aba em segundo plano) nao vira um salto.
      const dt = Math.min(now - last, 100)
      last = now
      const L = live.current
      let renderer = rendererRef.current
      if (renderer?.isLost) {
        // A placa caiu no meio: volta para a CPU.
        renderer.canvas.remove()
        rendererRef.current = null
        renderer = null
        setGpu(false)
      }

      // O giro automatico anda aqui, no mesmo quadro do desenho: liso.
      if (spinningRef.current) {
        rotRef.current = { ...rotRef.current, lon: rotRef.current.lon + L.focusSpin * dt }
        cpuDirtyRef.current = true
      }
      const wantClouds = cloudsRef.current && (L.hasWater || L.skyWet) && renderer !== null
      const target = wantClouds ? 1 : 0
      cloudMix += Math.sign(target - cloudMix) * Math.min(Math.abs(target - cloudMix), dt / 700)
      const cloudsMoving = wantClouds || cloudMix > 0
      if (cloudsMoving) cloudClock += dt / 1000

      // Vista de uma lua, o ceu anda mais devagar (MOON_VIEW_PACE). As
      // posicoes sao as mesmas.
      if (!L.editing) clock += dt * (L.focusMember?.orbit ? MOON_VIEW_PACE : 1)
      else if (!dirtyRef.current && !cloudsMoving && !spinningRef.current) return
      dirtyRef.current = false
      const canvas = canvasRef.current
      const back = backRef.current
      if (!canvas || !back) return
      const dpr = dprRef.current
      const { sphere: sp, visible: comps, rings, focusMember: fm, focusRoll: froll, systemRoll: sroll } = L
      const cw = Math.round(sp.cx * 2 * dpr)
      const ch = Math.round(sp.cy * 2 * dpr)
      for (const c of [canvas, back]) {
        if (c.width !== cw || c.height !== ch) {
          c.width = cw
          c.height = ch
        }
      }
      const ctx = canvas.getContext('2d')
      const bctx = back.getContext('2d')
      if (!ctx || !bctx) return
      const rot = rotRef.current
      const cx = sp.cx * dpr
      const cy = sp.cy * dpr
      const r = sp.r * dpr
      const sinLat = Math.sin(rot.lat)
      const t = clock
      const cam = camLonRef.current
      const cos = Math.cos(cam)
      const sin = Math.sin(cam)
      // Pixels por raio do planeta: o foco tem `size` raios e ocupa `r`.
      const unit = fm ? r / fm.size : r
      const [fx, fz] = fm ? positionOf(fm, t) : [0, 0]

      // Onde cada vizinho esta agora, relativo ao foco, no plano do equador
      // do planeta, girado pela camera e achatado pela inclinacao.
      const placed = comps.map((c) => {
        const [px, pz] = positionOf(c, t)
        const rx = px - fx
        const rz = pz - fz
        const sz = rz * cos + rx * sin
        const pr = c.size * unit
        // A orbita no plano do equador do planeta, tombada com ele.
        const [ox, oy] = screenOffset(rx, rz, cam, sinLat, sroll, unit)
        const x = cx + ox
        const y = cy + oy
        const reach = pr * Math.max(1, c.body.rings?.outer ?? 0)
        const onScreen = x + reach > 0 && x - reach < cw && y + reach > 0 && y - reach < ch
        return { c, x, y, depth: sz, pr, onScreen }
      })
      placed.sort((a, b) => a.depth - b.depth)

      const drawCompanion = (g: CanvasRenderingContext2D, p: (typeof placed)[number]) => {
        if (!p.onScreen) return
        const roll = rad(p.c.body.axialTilt ?? 0)
        ring(g, p.x, p.y, p.pr, p.c.body.rings, p.c.stops, sinLat, 'back', roll)
        const skyBody = skyRef.current && skyBodies.current.get(p.c.body.id)
        if (skyRef.current && skyBody) {
          // Na placa: o vizinho com as nuvens dele, desenhado no canto do
          // canvas do ceu e copiado para ca. Ate SKY_MAX de raio; maior que
          // isso, esticado.
          const pr = Math.min(p.pr, SKY_MAX)
          const d = Math.max(2, Math.ceil(pr * 2) + 2)
          skySize = Math.max(skySize, Math.ceil(d / 256) * 256)
          skyRef.current.render(
            skyBody.body,
            {
              width: d,
              height: d,
              cx: d / 2,
              cy: d / 2,
              r: pr,
              // O giro do vizinho: a lua travada gira junto com a orbita
              // (mostra sempre a mesma face ao planeta); o resto, pelo dia.
              rot: { lon: p.c.phase + p.c.spin * t, lat: rot.lat },
              roll,
              time: cloudClock,
              clouds: cloudMix,
              windSign: p.c.body.retrograde ? -1 : 1,
            },
            skySize,
          )
          const k = p.pr / pr
          g.drawImage(skyRef.current.canvas, 0, 0, d, d, p.x - (d * k) / 2, p.y - (d * k) / 2, d * k, d * k)
          ring(g, p.x, p.y, p.pr, p.c.body.rings, p.c.stops, sinLat, 'front', roll)
          return
        }
        const img = sprite(p.c, p.pr, rot.lat)
        // A esfera pode ter sido desenhada menor (teto) e e esticada aqui.
        const scale = p.pr / Math.min(p.pr, SPRITE_MAX)
        const dw = img.width * scale
        const dh = img.height * scale
        g.drawImage(img, p.x - dw / 2, p.y - dh / 2, dw, dh)
        ring(g, p.x, p.y, p.pr, p.c.body.rings, p.c.stops, sinLat, 'front', roll)
      }

      // Ordem de profundidade, do mais distante ao mais proximo. Uma lua na
      // metade da orbita voltada para a camera (depth > 0) passa na frente
      // do corpo em foco; na outra metade, por tras. Duas excecoes, de
      // proposito: o planeta-mae (orbit 0, visto de uma lua) fica sempre no
      // fundo -- e enorme e tamparia a lua que se esta olhando --, e com a
      // edicao ligada ninguem passa na frente de onde se pinta.
      const inFront = (p: (typeof placed)[number]) => !L.editing && p.c.orbit !== 0 && p.depth > 0
      bctx.clearRect(0, 0, cw, ch)
      ctx.clearRect(0, 0, cw, ch)
      for (const p of placed) if (!inFront(p)) drawCompanion(bctx, p)
      ring(bctx, cx, cy, r, rings, focusStopsRef.current, sinLat, 'back', froll)

      // A esfera: na placa de video, numa camada propria entre as duas; sem
      // ela, na CPU, por cima do fundo.
      const fb = focusBodyRef.current
      if (renderer && fb) {
        renderer.render(fb, {
          width: cw,
          height: ch,
          cx,
          cy,
          r,
          rot,
          roll: froll,
          time: cloudClock,
          clouds: cloudMix,
          // O corpo que gira ao contrario tem os ventos ao contrario.
          windSign: -L.spinSign,
        })
      } else {
        const focus = cpuFocus(now, cw, ch, dpr)
        if (focus) {
          bctx.imageSmoothingEnabled = true
          bctx.imageSmoothingQuality = 'high'
          bctx.drawImage(focus, 0, 0, cw, ch)
        }
      }

      // Costa e fronteiras, em vetor por cima da pele: finas em qualquer
      // zoom. A costa esmaece de longe, como no mapa plano, medida em
      // pixels de tela por pixel do mapa no equador.
      const outlines = L.version === linesStaleRef.current ? null : linesRef.current
      if (outlines) {
        const density = (Math.PI * 2 * sp.r) / L.mapWidth
        ctx.save()
        ctx.lineJoin = 'round'
        ctx.lineCap = 'round'
        ctx.lineWidth = BORDER_WIDTH * dpr
        for (const b of outlines.borders) {
          ctx.strokeStyle = b.color
          strokeLineSet(ctx, b.lines, density * dpr, rot, cx, cy, r, froll)
        }
        ctx.lineWidth = COAST_WIDTH * dpr
        ctx.strokeStyle = 'rgba(15,15,15,' + coastAlpha(density).toFixed(3) + ')'
        strokeLineSet(ctx, outlines.coast, density * dpr, rot, cx, cy, r, froll)
        ctx.restore()
      }

      // Os nomes dos paises, so com o globo aproximado. Por baixo dos aneis e
      // das luas que passam na frente.
      const zoom = sp.r / Math.min(sp.cx * 2, sp.cy * 2)
      // Os pontos por nivel, como no mapa plano: de longe so as capitais.
      const tiers = poiTiersAt(zoom / GLOBE_FIT)
      const shownPois = L.pois.filter((p) => p.id === L.selectedPoi || POI_TYPES[p.type].tier <= tiers)
      if (L.names.length && zoom > NAMES_ZOOM) {
        drawNames(ctx, L.names, shownPois, L.selectedSlot, sp, rot, froll, L.mapWidth, L.mapHeight, dpr,
          Math.min(1, (zoom - NAMES_ZOOM) / NAMES_FADE))
      }

      ring(ctx, cx, cy, r, rings, focusStopsRef.current, sinLat, 'front', froll)

      // As luas do lado de ca da orbita, por cima do corpo e dos aneis dele.
      for (const p of placed) if (inFront(p)) drawCompanion(ctx, p)

      // O pincel, projetado na esfera: perto da borda vira elipse, e mostra
      // exatamente o chao que vai pegar.
      const at = cursorRef.current
      if (L.showBrush && at) {
        const rho = L.rho
        const sphereNow = { cx, cy, r }
        const [lon1, lat1] = at
        const sinA = Math.sin(lat1)
        const cosA = Math.cos(lat1)
        ctx.save()
        ctx.beginPath()
        let pen = false
        for (let k = 0; k <= 64; k++) {
          const th = (k / 64) * Math.PI * 2
          const lat2 = Math.asin(sinA * Math.cos(rho) + cosA * Math.sin(rho) * Math.cos(th))
          const lon2 =
            lon1 + Math.atan2(Math.sin(th) * Math.sin(rho) * cosA, Math.cos(rho) - sinA * Math.sin(lat2))
          const q = projectPoint(lon2, lat2, sphereNow, rot, froll)
          if (!q.visible) {
            pen = false
            continue
          }
          if (pen) ctx.lineTo(q.x, q.y)
          else ctx.moveTo(q.x, q.y)
          pen = true
        }
        ctx.strokeStyle = 'rgba(0,0,0,0.6)'
        ctx.lineWidth = 3 * dpr
        ctx.stroke()
        ctx.strokeStyle = L.brushColor
        ctx.lineWidth = 1.5 * dpr
        ctx.stroke()
        ctx.restore()
      }

      // Laco em andamento, na tela, ja mostrando a volta que vai fechar.
      const lasso = lassoRef.current
      if (lasso && lasso.length > 1) {
        ctx.save()
        ctx.beginPath()
        ctx.moveTo(lasso[0].x * dpr, lasso[0].y * dpr)
        for (let i = 1; i < lasso.length; i++) ctx.lineTo(lasso[i].x * dpr, lasso[i].y * dpr)
        ctx.closePath()
        ctx.fillStyle = L.cutting ? 'rgba(255,120,110,0.25)' : 'rgba(255,211,122,0.25)'
        ctx.fill()
        ctx.strokeStyle = 'rgba(0,0,0,0.65)'
        ctx.lineWidth = 3 * dpr
        ctx.stroke()
        ctx.setLineDash([7 * dpr, 5 * dpr])
        ctx.strokeStyle = L.cutting ? '#ff9b8f' : '#ffe9b0'
        ctx.lineWidth = 1.5 * dpr
        ctx.stroke()
        ctx.restore()
      }

      // Os pontos do corpo sao elementos da pagina, por cima do desenho,
      // levados a cada quadro: os do outro lado do globo, ou atras de uma lua
      // que passa na frente, somem.
      const covers = placed
        .filter((p) => p.onScreen && inFront(p))
        .map((p) => ({ x: p.x / dpr, y: p.y / dpr, r: p.pr / dpr }))
      const shownIds = new Set(shownPois.map((p) => p.id))
      for (const poi of L.pois) {
        const el = poiRefs.current.get(poi.id)
        if (!el) continue
        const [lon, lat] = lonLatOf(poi.x, poi.y, L.mapWidth, L.mapHeight)
        const q = projectPoint(lon, lat, sp, rot, froll)
        const hidden =
          !shownIds.has(poi.id) || !q.visible || covers.some((c) => Math.hypot(q.x - c.x, q.y - c.y) < c.r)
        el.style.display = hidden ? 'none' : ''
        if (!hidden) {
          el.style.left = q.x + 'px'
          el.style.top = q.y + 'px'
        }
      }

      // Os nomes acompanham os corpos; quem esta escondido atras do foco some.
      for (const p of placed) {
        const label = labelsRef.current.get(p.c.body.id)
        if (!label) continue
        // Atras do foco o nome some; na frente, acompanha a lua.
        const hidden = !p.onScreen || (!inFront(p) && Math.hypot(p.x - cx, p.y - cy) < r)
        const hit = Math.max(14, (p.pr * 2) / dpr)
        label.style.display = hidden ? 'none' : ''
        label.style.left = p.x / dpr + 'px'
        label.style.top = p.y / dpr + 'px'
        label.style.width = hit + 'px'
        label.style.height = hit + 'px'
      }

      // A leitura da barra, so quando muda de grau.
      const readout =
        ((((rot.lon * 180) / Math.PI + 540) % 360) - 180).toFixed(0) +
        'deg, ' +
        ((rot.lat * 180) / Math.PI).toFixed(0) +
        'deg'
      if (readout !== lastReadout && readoutRef.current) {
        readoutRef.current.textContent = readout
        lastReadout = readout
      }
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])

  /* ------------------------------------------------------------ edicao */
  // Entrar na edicao para o giro: ninguem pinta um alvo andando.
  useEffect(() => {
    if (props.editing) setSpinning(false)
    else cursorRef.current = null
  }, [props.editing])

  /** Espaco segurado: o arrasto gira mesmo com uma ferramenta de pintura. */
  const spaceRef = useRef(false)
  useEffect(() => {
    if (!props.editing) return
    const down = (e: KeyboardEvent) => {
      if (e.key !== ' ' || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName) || (e.target as HTMLElement).isContentEditable) return
      e.preventDefault()
      spaceRef.current = true
    }
    const up = (e: KeyboardEvent) => {
      if (e.key === ' ') spaceRef.current = false
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      spaceRef.current = false
    }
  }, [props.editing])

  const strokeRef = useRef<{ session: PaintSession; last: [number, number] | null } | null>(null)

  const stagePoint = (event: React.PointerEvent) => {
    const rect = hostRef.current?.getBoundingClientRect()
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) }
  }

  /** Tela -> (lon, lat) na esfera, ou null fora dela. */
  const lonLatAt = (event: React.PointerEvent): [number, number] | null => {
    const rect = hostRef.current?.getBoundingClientRect()
    if (!rect) return null
    return unproject(event.clientX - rect.left, event.clientY - rect.top, sphere, rotRef.current, focusRoll)
  }

  const paints = props.editing && PAINT_TOOLS.includes(props.tool)

  const onPointerDown = (event: React.PointerEvent) => {
    ;(event.currentTarget as Element).setPointerCapture?.(event.pointerId)
    setSpinning(false)
    spinningRef.current = false
    if (paints && event.button === 0 && !spaceRef.current && areaTool) {
      lassoRef.current = [stagePoint(event)]
      return
    }
    if (paints && event.button === 0 && !spaceRef.current) {
      const session = props.beginStroke()
      if (session) {
        const at = lonLatAt(event)
        if (at) session.apply((ink) => stampSphericalDisc(ink, at[0], at[1], rho))
        strokeRef.current = { session, last: at }
        linesStaleRef.current = props.version
        coarseRef.current = true
        return
      }
    }
    draggingRef.current = { x: event.clientX, y: event.clientY, moved: false }
    coarseRef.current = true
  }

  /** Escreve a leitura do lugar debaixo do mouse, sem render do React. */
  const showHover = (at: [number, number] | null) => {
    const el = hoverRef.current
    if (!el) return
    let text: string | null = null
    if (at && props.hoverInfo) {
      const x = Math.min(base.width - 1, Math.max(0, Math.floor(((at[0] + Math.PI) / (Math.PI * 2)) * base.width)))
      const y = Math.min(base.height - 1, Math.max(0, Math.floor(((Math.PI / 2 - at[1]) / Math.PI) * base.height)))
      text = props.hoverInfo(x, y)
    }
    if (el.textContent !== (text ?? '')) el.textContent = text ?? ''
    el.style.display = text ? '' : 'none'
  }

  const onPointerMove = (event: React.PointerEvent) => {
    // Arrastando, o globo gira debaixo do mouse: a leitura espera ele parar.
    showHover(draggingRef.current?.moved ? null : lonLatAt(event))
    if (props.editing) {
      cursorRef.current = lonLatAt(event)
      dirtyRef.current = true
    }
    const lasso = lassoRef.current
    if (lasso) {
      const p = stagePoint(event)
      const last = lasso[lasso.length - 1]
      if (Math.hypot(p.x - last.x, p.y - last.y) >= 2) {
        lasso.push(p)
        dirtyRef.current = true
      }
      return
    }
    const stroke = strokeRef.current
    if (stroke) {
      const at = lonLatAt(event)
      // Fora do disco a caneta levanta; volta a pintar quando entrar de novo.
      if (at) {
        const from = stroke.last
        stroke.session.apply((ink) =>
          from ? stampSphericalStroke(ink, from, at, rho) : stampSphericalDisc(ink, at[0], at[1], rho),
        )
      }
      stroke.last = at
      return
    }
    const drag = draggingRef.current
    if (!drag) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (Math.hypot(dx, dy) > 3) {
      drag.moved = true
      draggedRef.current = true
    }
    drag.x = event.clientX
    drag.y = event.clientY
    // Um pixel de arrasto empurra o mesmo tanto de superficie, qualquer que
    // seja o tamanho do globo na tela. O arrasto e lido no referencial do
    // corpo inclinado, para a superficie seguir o mouse. A camera do sistema
    // gira junto.
    const bx = dx * Math.cos(focusRoll) + dy * Math.sin(focusRoll)
    const by = -dx * Math.sin(focusRoll) + dy * Math.cos(focusRoll)
    camLonRef.current -= bx / sphere.r
    const r = rotRef.current
    rotRef.current = { lon: r.lon - bx / sphere.r, lat: clampLat(r.lat + by / sphere.r) }
    cpuDirtyRef.current = true
    dirtyRef.current = true
  }

  const onPointerUp = (event: React.PointerEvent) => {
    // Balde: um clique sem arrastar enche a regiao debaixo do mouse -- que,
    // no planeta, da a volta no antimeridiano e passa pelos polos.
    const click = draggingRef.current
    if (click && !click.moved && props.editing && props.tool === 'bucket' && event.button === 0) {
      const at = lonLatAt(event)
      const session = at ? props.beginStroke() : null
      if (at && session) {
        const x = ((at[0] + Math.PI) / (Math.PI * 2)) * base.width
        const y = ((Math.PI / 2 - at[1]) / Math.PI) * base.height
        linesStaleRef.current = props.version
        session.apply((ink) =>
          bucketFill(ink.target, ink.base, x, y, ink.value, ink.allowed, ink.journal, ink.keep),
        )
        session.end()
      }
    }
    const lasso = lassoRef.current
    if (lasso) {
      lassoRef.current = null
      dirtyRef.current = true
      // A volta vira mascara na tela; cada pixel do mapa e projetado com a
      // rotacao de agora e testado contra ela (ver fillScreenMask).
      const mask = lasso.length >= 3 ? lassoMask(lasso, size.w, size.h) : null
      const session = mask ? props.beginStroke() : null
      if (mask && session) {
        linesStaleRef.current = props.version
        session.apply((ink) => fillScreenMask(ink, mask, sphere, rotRef.current, focusRoll))
        session.end()
      }
      return
    }
    const stroke = strokeRef.current
    if (stroke) {
      strokeRef.current = null
      stroke.session.end()
    }
    draggingRef.current = null
    coarseRef.current = false
    // Um redesenho em resolucao cheia agora que a mao parou.
    cpuDirtyRef.current = true
    dirtyRef.current = true
  }

  useEffect(() => {
    const node = hostRef.current
    if (!node) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      zoomedRef.current = true
      setRadius((r) => {
        const next = r * Math.exp(-event.deltaY * 0.0014)
        return next < MIN_R ? MIN_R : next > MAX_R ? MAX_R : next
      })
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [])

  return (
    <div className="globe">
      <div className="globe-bar">
        <strong>{props.world.name}</strong>
        <span className="muted small" ref={readoutRef} />
        <div className="spacer" />
        <button
          className={'chip' + (spinning ? ' active' : '')}
          onClick={() => setSpinning((v) => !v)}
        >
          Girar
        </button>
        {gpu && (hasWater || skyWet) && (
          <button
            className={'chip' + (clouds ? ' active' : '')}
            title={
              props.editing
                ? 'Nuvens pela água e pelos ventos (desligadas por padrão ao editar)'
                : 'Nuvens pela água e pelos ventos'
            }
            onClick={() => setClouds((v) => !v)}
          >
            Nuvens
          </button>
        )}
        <button
          className={'chip' + (showPois ? ' active' : '')}
          onClick={() => setShowPois((v) => !v)}
        >
          Pontos
        </button>
        <button
          className={'chip' + (showBorders ? ' active' : '')}
          title="Fronteiras e linha de costa na esfera"
          onClick={() => setShowBorders((v) => !v)}
        >
          Fronteiras
        </button>
        {companions.length > 0 && (
          <button
            className={'chip' + (showSystem ? ' active' : '')}
            title={body.parentId ? 'O planeta e as luas irmãs' : 'As luas deste planeta'}
            onClick={() => setShowSystem((v) => !v)}
          >
            Sistema ({companions.length})
          </button>
        )}
        {hasDistances && (
          <button
            className={'chip' + (showChart ? ' active' : '')}
            title="Mostrar distâncias reais: o sistema visto de cima, em escala"
            onClick={() => setShowChart((v) => !v)}
          >
            Distâncias reais
          </button>
        )}
        <button
          className="chip"
          onClick={() => {
            rotRef.current = { lon: 0, lat: 0.35 }
            cpuDirtyRef.current = true
            camLonRef.current = camHomeRef.current
            draggedRef.current = false
            zoomedRef.current = false
            setSize((s) => ({ ...s }))
          }}
        >
          Centralizar
        </button>
        <button className="icon-button" title="Voltar ao mapa (Esc)" onClick={props.onClose}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M6 6l12 12M18 6L6 18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>

      <div
        className={
          'globe-stage' +
          (paints ? ' globe-stage--paint' : '') +
          (props.editing && props.tool === 'bucket' ? ' globe-stage--bucket' : '')
        }
        ref={hostRef}
        onContextMenu={(e) => {
          if (props.editing) e.preventDefault()
        }}
        onPointerLeave={() => {
          showHover(null)
          cursorRef.current = null
          dirtyRef.current = true
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <canvas ref={backRef} style={{ width: size.w, height: size.h }} className="globe-canvas" />
        <div ref={glHostRef} className="globe-gl" />
        <canvas ref={canvasRef} style={{ width: size.w, height: size.h }} className="globe-canvas" />
        <div ref={hoverRef} className="map-status" style={{ display: 'none' }} />

        {/* O halo nao e enfeite: sem ele a borda do disco serrilha. */}
        <div
          className="globe-halo"
          style={{
            left: sphere.cx - radius,
            top: sphere.cy - radius,
            width: radius * 2,
            height: radius * 2,
          }}
        />

        {pois.map((poi) => (
          <button
            key={poi.id}
            ref={(node) => {
              if (node) poiRefs.current.set(poi.id, node)
              else poiRefs.current.delete(poi.id)
            }}
            className={'globe-poi' + (poi.id === props.selectedPoi ? ' is-selected' : '')}
            style={{ display: 'none' }}
            title={poi.name + ' - ' + POI_TYPES[poi.type].label}
            onClick={(e) => {
              e.stopPropagation()
              props.onSelectPoi(poi.id)
            }}
          >
            <PoiMark type={poi.type} size={Math.round(POI_TYPES[poi.type].size * 0.8)} />
          </button>
        ))}

        {visible.map((c) => (
          <button
            key={c.body.id}
            ref={(node) => {
              if (node) labelsRef.current.set(c.body.id, node)
              else labelsRef.current.delete(c.body.id)
            }}
            className="globe-body"
            title={'Ir para ' + c.body.name}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => props.onOpenBody(c.body.id)}
          >
            <span className="globe-body-name">
              {c.body.name}
              <small>{c.body.parentId ? 'lua' : 'planeta'}</small>
            </span>
          </button>
        ))}

        {!ready && <p className="muted small globe-hint">Montando o globo...</p>}

        {showChart && hasDistances && source && (
          <SystemChart
            planet={source.planet}
            focusId={body.id}
            onOpen={(id) => {
              if (id !== body.id) props.onOpenBody(id)
            }}
            onClose={() => setShowChart(false)}
          />
        )}
      </div>

      <p className="globe-foot muted small">
        {props.editing
          ? 'Pintando na esfera: botão direito ou Espaço + arraste giram, roda aproxima, Ctrl+Z desfaz. Esc volta ao mapa.'
          : 'Arraste para girar, roda do mouse para aproximar. Clique num corpo do céu para ir até ele. Esc volta ao mapa.'}
      </p>
    </div>
  )
}

/**
 * Os nomes dos paises na esfera, com a diagramacao do mapa plano
 * (layoutLabels): cada pais e medido pelo tamanho que ocupa agora na tela --
 * a area encolhe com a latitude e perto da borda do disco --, os pequenos
 * ficam sem nome, e nenhum nome pisa em outro nem num ponto.
 */
function drawNames(
  ctx: CanvasRenderingContext2D,
  names: { slot: number; name: string; lon: number; lat: number; area: number; span: number }[],
  pois: Poi[],
  selectedSlot: number | null,
  sp: { cx: number; cy: number; r: number },
  rot: { lon: number; lat: number },
  roll: number,
  mapWidth: number,
  mapHeight: number,
  dpr: number,
  alpha: number,
) {
  const w = sp.cx * 2
  const h = sp.cy * 2
  /** Angulo solido de um pixel do mapa no equador (esferorradianos). */
  const pixel = (2 * Math.PI * Math.PI) / (mapWidth * mapHeight)
  const items: CountryLabelIn[] = []
  for (const n of names) {
    const q = projectPoint(n.lon, n.lat, sp, rot, roll)
    if (!q.visible || q.x < -200 || q.y < -60 || q.x > w + 200 || q.y > h + 60) continue
    const dx = (q.x - sp.cx) / sp.r
    const dy = (q.y - sp.cy) / sp.r
    const facing = Math.sqrt(Math.max(0, 1 - dx * dx - dy * dy))
    if (facing < NAME_MIN_FACING) continue
    const cosLat = Math.cos(n.lat)
    const side = Math.sqrt(n.area * pixel * cosLat * facing) * sp.r
    const selected = n.slot === selectedSlot
    if (side < NAME_MIN_SIDE && !selected) continue
    items.push({
      slot: n.slot,
      name: n.name,
      sea: false,
      anchor: [q.x, q.y],
      // layoutLabels mede o pais por raiz(area) * escala: aqui, escala 1.
      area: side * side,
      span: n.span * ((2 * Math.PI) / mapWidth) * cosLat * sp.r * Math.max(facing, 0.5),
      selected,
    })
  }
  if (!items.length) return
  // Os pontos sao obstaculos: nome nenhum cai em cima de um alfinete.
  const pins: PoiLabelIn[] = []
  for (const poi of pois) {
    const [lon, lat] = lonLatOf(poi.x, poi.y, mapWidth, mapHeight)
    const q = projectPoint(lon, lat, sp, rot, roll)
    if (q.visible) pins.push({ id: poi.id, name: '', x: q.x, y: q.y, rank: 0, selected: false })
  }
  const laid = layoutLabels(
    items,
    pins,
    // Coordenadas ja de tela; o "mapa" e largo demais para se repetir.
    { x: 0, y: 0, scale: 1, w, h, mapWidth: 1e9, wrap: true },
    (text, px, sea, tracking) => {
      ctx.font = labelFont(px, sea)
      ctx.letterSpacing = tracking + 'px'
      return ctx.measureText(text).width
    },
    null,
  )
  ctx.save()
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.globalAlpha = alpha
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'
  ctx.fillStyle = '#1b252f'
  for (const label of laid.countries) {
    ctx.font = labelFont(label.size, false)
    ctx.letterSpacing = label.tracking.toFixed(2) + 'px'
    ctx.lineWidth = Math.max(2, label.size / 4)
    const lineHeight = label.size * 1.15
    const top = label.y - (lineHeight * (label.lines.length - 1)) / 2
    const lx = label.x + label.tracking / 2
    label.lines.forEach((line, k) => {
      ctx.strokeText(line, lx, top + k * lineHeight)
      ctx.fillText(line, lx, top + k * lineHeight)
    })
  }
  ctx.restore()
}

/** Sem pontos: a mesma lista vazia sempre, para nada mudar a toa. */
const NO_POIS: Poi[] = []
