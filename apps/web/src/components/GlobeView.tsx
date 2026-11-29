import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { BodyMeta, BodySummary, RingSpec } from '@valenzia/shared'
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
import type { PaintSession } from './MapView'
import { gestureOf } from '../lib/tools'
import { drawRingHalf, ringStops, type RingStop } from '../lib/rings'
import { strokeOnSphere, toSphere, type SpherePolyline } from '../lib/globeLines'
import { coastAlpha } from '../lib/vectorPaint'
import type { Loop } from '../lib/trace'
import { api } from '../lib/api'
import { companionTexture } from '../lib/companionTexture'
import { POI_TYPES } from '../lib/poiTypes'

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
  onSelectPoi: (id: string) => void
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
const MAX_R = 1400
/** Uma volta completa a cada ~40 segundos. */
const SPIN = 0.0004
/** A lua mais proxima da uma volta no ceu a cada ~30 segundos. */
const ORBIT = 0.00021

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
  stops: RingStop[] | null
}

interface Companion extends Member {
  texture: Texture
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

/** O sistema inteiro: o planeta no centro e as luas em fila, sem encostar. */
function systemLayout(planet: BodySummary, moons: BodySummary[]): Member[] {
  const members: Member[] = [
    {
      body: planet,
      size: 1,
      orbit: 0,
      phase: 0,
      speed: 0,
      stops: planet.rings ? ringStops(planet.rings) : null,
    },
  ]
  let edge = Math.max(1, planet.rings?.outer ?? 0) + 0.9
  moons.forEach((body, k) => {
    const size = apparentSize(body.radiusKm / planet.radiusKm)
    const reach = size * Math.max(1, body.rings?.outer ?? 0)
    const orbit = edge + reach
    edge = orbit + reach + 0.6
    members.push({
      body,
      size,
      orbit,
      // Fases espalhadas pelo angulo de ouro: ninguem nasce em cima de ninguem.
      phase: k * 2.39996 + 0.6,
      speed: ORBIT / (1 + k * 0.55),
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
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [rotation, setRotation] = useState<Rotation>({ lon: 0, lat: 0.35 })
  const [radius, setRadius] = useState(0)
  const [spinning, setSpinning] = useState(true)
  const [showPois, setShowPois] = useState(true)
  const [showSystem, setShowSystem] = useState(true)
  /** Fronteiras e costa, em vetor por cima da pele: ligadas por padrao. */
  const [showBorders, setShowBorders] = useState(true)
  const [system, setSystem] = useState<{ focus: Member; others: Companion[] } | null>(null)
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
  /** Enquanto a mao gira, desenha em meia resolucao: quatro vezes menos conta. */
  const coarseRef = useRef(false)
  const frameRef = useRef<number | null>(null)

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

  /* ------------------------------------------------------------ vizinhos */
  useEffect(() => {
    let alive = true
    api
      .listBodies()
      .then(async (tree) => {
        const planet = tree.find((p) => p.id === (body.parentId ?? body.id))
        if (!planet) return
        const members = systemLayout(planet, planet.moons)
        const focus = members.find((m) => m.body.id === body.id)
        if (!focus) return
        const others = members.filter((m) => m !== focus)
        const textures = await Promise.all(others.map((m) => companionTexture(m.body)))
        if (!alive) return
        setSystem({ focus, others: others.map((m, i) => ({ ...m, texture: textures[i] })) })
      })
      .catch(() => {
        // Sem o atlas, o globo segue sozinho.
      })
    return () => {
      alive = false
    }
  }, [body])

  const visible = useMemo(() => (showSystem ? companions : []), [showSystem, companions])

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
   * A textura, reduzida uma vez e lida em memoria. Fica num efeito, e nao num
   * memo, porque quem repinta o mapa e um efeito de layout do editor: ler
   * durante a renderizacao pegaria a textura do quadro anterior.
   */
  const [texture, setTexture] = useState<Texture | null>(null)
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
    if (props.editing) return
    const key = props.version + ':' + base.width + 'x' + base.height
    if (vectorDone.current === key) return
    const made = makeTexture()
    if (!made) return
    const { canvas: source, vector } = made
    const ctx = source.getContext('2d', { willReadFrequently: true })
    if (!ctx) return
    const image = ctx.getImageData(0, 0, source.width, source.height)
    setTexture({ data: image.data, width: source.width, height: source.height })
    if (vector) vectorDone.current = key
    else if (retry < MAX_RETRIES) setPending(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.version, base.width, base.height, retry, props.editing])

  /**
   * A pele de edicao: o composto raster no tamanho do mapa, montado uma vez e
   * depois recomposto so no retangulo que cada repintura do mapa avisa. Assim
   * a tinta aparece na esfera enquanto a mao pinta -- refazer a pele vetorial
   * (~16 Mpx) a cada carimbo seria inviavel.
   */
  const [paintTick, setPaintTick] = useState(0)
  const { composeRaster, subscribeRepaint } = props
  useEffect(() => {
    if (!props.editing) return
    const data = new Uint8ClampedArray(base.width * base.height * 4)
    composeRaster(data, null)
    const tex: Texture = { data, width: base.width, height: base.height }
    setTexture(tex)
    const off = subscribeRepaint((rect) => {
      composeRaster(tex.data, rect)
      setPaintTick((n) => n + 1)
    })
    return () => {
      off()
      // Saiu da edicao (ou a pele mudou): a vetorial tem de ser refeita.
      vectorDone.current = ''
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.editing, props.rasterKey, base.width, base.height])

  /** Costa e fronteiras ja na esfera, prontas para girar e projetar. */
  const linesRef = useRef<{ coast: SpherePolyline[]; borders: { lines: SpherePolyline[]; color: string }[] } | null>(null)
  const { makeLines } = props
  useEffect(() => {
    if (!showBorders) {
      linesRef.current = null
      return
    }
    const lines = makeLines()
    if (!lines && retry < MAX_RETRIES) setPending(true)
    dirtyRef.current = true
    linesRef.current = lines && {
      coast: toSphere(lines.coast, base.width, base.height),
      borders: lines.borders.map((b) => ({
        lines: toSphere(b.loops, base.width, base.height),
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

  /* ---------------------------------------------------- o corpo em foco */
  // A esfera do foco e a parte cara: so e refeita quando gira ou muda de
  // tamanho, num canvas fora da tela. A cena por cima e montada a cada quadro.
  const focusRef = useRef<HTMLCanvasElement | null>(null)
  const dprRef = useRef(1)
  useEffect(() => {
    if (!texture || !size.w || !size.h || !radius) return
    // Teto de 1,5: o globo e uma imagem macia, e cada ponto a mais custa um
    // seno e um arco-tangente.
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    dprRef.current = dpr
    // Em movimento (girando ou arrastando), desenha em meia resolucao e a
    // cena amplia com suavizacao: 4x menos conta, e o resultado fica macio
    // em vez de serrilhado. Parado, resolucao cheia.
    const scale = coarseRef.current || spinning ? 0.5 : 1
    const w = Math.max(1, Math.round(size.w * dpr * scale))
    const h = Math.max(1, Math.round(size.h * dpr * scale))
    const canvas = focusRef.current ?? document.createElement('canvas')
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const image = ctx.createImageData(w, h)
    const k = dpr * scale
    renderGlobe(
      image,
      texture,
      { cx: sphere.cx * k, cy: sphere.cy * k, r: sphere.r * k },
      rotation,
      1,
      focusRoll,
    )
    ctx.putImageData(image, 0, 0)
    focusRef.current = canvas
    dirtyRef.current = true
  }, [texture, sphere, rotation, size, radius, spinning, focusRoll, paintTick])

  /* ---------------------------------------------------- a cena, a cada quadro */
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
  const liveNow = {
    rotation,
    sphere,
    visible,
    rings: body.rings,
    focusMember,
    focusRoll,
    systemRoll,
    mapWidth,
    version,
    rho,
    showBrush,
    cutting,
    editing: props.editing,
    brushColor,
  }
  const live = useRef(liveNow)
  live.current = liveNow
  /**
   * Editando, o ceu para (as luas nao orbitam) e a cena so e redesenhada
   * quando algo muda: giro, zoom, pincel, laco, tinta, linhas. Cada
   * renderizacao e cada mudanca nos refs da cena marcam isto.
   */
  const dirtyRef = useRef(true)
  dirtyRef.current = true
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
  /** Os marcadores de pontos: uma lua que passa na frente os encobre. */
  const poiRefs = useRef(new Map<string, HTMLButtonElement>())

  useEffect(() => {
    let raf = 0
    /** O relogio das orbitas: so anda fora da edicao. */
    let clock = 0
    let last = performance.now()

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

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw)
      const dt = now - last
      last = now
      // Vista de uma lua, o ceu anda 5x mais devagar: o planeta enorme nao
      // sai de quadro em poucos segundos. As posicoes sao as mesmas.
      if (!live.current.editing) clock += dt * (live.current.focusMember?.orbit ? 0.2 : 1)
      else if (!dirtyRef.current) return
      dirtyRef.current = false
      const canvas = canvasRef.current
      const focus = focusRef.current
      if (!canvas || !focus) return
      const full = live.current.sphere
      const cw = Math.round(full.cx * 2 * dprRef.current)
      const ch = Math.round(full.cy * 2 * dprRef.current)
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw
        canvas.height = ch
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const {
        rotation: rot,
        sphere: sp,
        visible: comps,
        rings,
        focusMember: fm,
        focusRoll: froll,
        systemRoll: sroll,
      } = live.current
      const dpr = dprRef.current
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
        const onScreen =
          x + reach > 0 && x - reach < canvas.width && y + reach > 0 && y - reach < canvas.height
        return { c, x, y, depth: sz, pr, onScreen }
      })
      placed.sort((a, b) => a.depth - b.depth)

      const drawCompanion = (p: (typeof placed)[number]) => {
        if (!p.onScreen) return
        const roll = rad(p.c.body.axialTilt ?? 0)
        ring(ctx, p.x, p.y, p.pr, p.c.body.rings, p.c.stops, sinLat, 'back', roll)
        const img = sprite(p.c, p.pr, rot.lat)
        // A esfera pode ter sido desenhada menor (teto) e e esticada aqui.
        const scale = p.pr / Math.min(p.pr, SPRITE_MAX)
        const dw = img.width * scale
        const dh = img.height * scale
        ctx.drawImage(img, p.x - dw / 2, p.y - dh / 2, dw, dh)
        ring(ctx, p.x, p.y, p.pr, p.c.body.rings, p.c.stops, sinLat, 'front', roll)
      }

      // Ordem de profundidade, do mais distante ao mais proximo. Uma lua na
      // metade da orbita voltada para a camera (depth > 0) passa na frente
      // do corpo em foco; na outra metade, por tras. Duas excecoes, de
      // proposito: o planeta-mae (orbit 0, visto de uma lua) fica sempre no
      // fundo -- e enorme e tamparia a lua que se esta olhando --, e com a
      // edicao ligada ninguem passa na frente de onde se pinta.
      const inFront = (p: (typeof placed)[number]) =>
        !live.current.editing && p.c.orbit !== 0 && p.depth > 0
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      for (const p of placed) if (!inFront(p)) drawCompanion(p)
      ring(ctx, cx, cy, r, rings, focusStopsRef.current, sinLat, 'back', froll)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(focus, 0, 0, canvas.width, canvas.height)

      // Costa e fronteiras, em vetor por cima da pele: finas em qualquer
      // zoom. A costa esmaece de longe, como no mapa plano, medida em
      // pixels de tela por pixel do mapa no equador.
      const outlines = live.current.version === linesStaleRef.current ? null : linesRef.current
      if (outlines) {
        ctx.save()
        ctx.lineJoin = 'round'
        ctx.lineCap = 'round'
        ctx.lineWidth = BORDER_WIDTH * dpr
        for (const b of outlines.borders) {
          ctx.strokeStyle = b.color
          strokeOnSphere(ctx, b.lines, rot, cx, cy, r, froll)
        }
        const density = (Math.PI * 2 * sp.r) / live.current.mapWidth
        ctx.lineWidth = COAST_WIDTH * dpr
        ctx.strokeStyle = 'rgba(15,15,15,' + coastAlpha(density).toFixed(3) + ')'
        strokeOnSphere(ctx, outlines.coast, rot, cx, cy, r, froll)
        ctx.restore()
      }

      ring(ctx, cx, cy, r, rings, focusStopsRef.current, sinLat, 'front', froll)

      // As luas do lado de ca da orbita, por cima do corpo e dos aneis dele.
      for (const p of placed) if (inFront(p)) drawCompanion(p)

      // O pincel, projetado na esfera: perto da borda vira elipse, e mostra
      // exatamente o chao que vai pegar.
      const at = cursorRef.current
      if (live.current.showBrush && at) {
        const rho = live.current.rho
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
        ctx.strokeStyle = live.current.brushColor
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
        ctx.fillStyle = live.current.cutting ? 'rgba(255,120,110,0.25)' : 'rgba(255,211,122,0.25)'
        ctx.fill()
        ctx.strokeStyle = 'rgba(0,0,0,0.65)'
        ctx.lineWidth = 3 * dpr
        ctx.stroke()
        ctx.setLineDash([7 * dpr, 5 * dpr])
        ctx.strokeStyle = live.current.cutting ? '#ff9b8f' : '#ffe9b0'
        ctx.lineWidth = 1.5 * dpr
        ctx.stroke()
        ctx.restore()
      }

      // Os pontos do corpo sao elementos da pagina, por cima do desenho: os
      // que caem atras de uma lua que passa na frente somem com ela.
      const covers = placed
        .filter((p) => p.onScreen && inFront(p))
        .map((p) => ({ x: p.x / dpr, y: p.y / dpr, r: p.pr / dpr }))
      for (const el of poiRefs.current.values()) {
        const px = parseFloat(el.style.left)
        const py = parseFloat(el.style.top)
        const hidden = covers.some((c) => Math.hypot(px - c.x, py - c.y) < c.r)
        el.style.visibility = hidden ? 'hidden' : ''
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
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])

  // Giro automatico, ate a mao encostar. No sentido normal (anti-horario
  // visto do polo norte, como a Terra) a superficie anda da esquerda para a
  // direita, e a longitude no centro da tela diminui; a retrograda inverte.
  const spinSign = body.retrograde ? 1 : -1
  useEffect(() => {
    if (!spinning) return
    let last = performance.now()
    const step = (now: number) => {
      const dt = now - last
      // ~30 quadros por segundo bastam para um giro lento, e deixam folga
      // para a esfera em resolucao cheia.
      if (dt >= 40) {
        last = now
        setRotation((r) => ({ ...r, lon: r.lon + spinSign * SPIN * dt }))
      }
      frameRef.current = requestAnimationFrame(step)
    }
    frameRef.current = requestAnimationFrame(step)
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current)
    }
  }, [spinning, spinSign])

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
      if (e.key !== ' ' || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName)) return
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
  /** Laco em andamento, em pixels do palco (CSS). */
  const lassoRef = useRef<{ x: number; y: number }[] | null>(null)

  const stagePoint = (event: React.PointerEvent) => {
    const rect = hostRef.current?.getBoundingClientRect()
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) }
  }

  /** Tela -> (lon, lat) na esfera, ou null fora dela. */
  const lonLatAt = (event: React.PointerEvent): [number, number] | null => {
    const rect = hostRef.current?.getBoundingClientRect()
    if (!rect) return null
    return unproject(event.clientX - rect.left, event.clientY - rect.top, sphere, rotation, focusRoll)
  }

  const paints = props.editing && PAINT_TOOLS.includes(props.tool)

  const onPointerDown = (event: React.PointerEvent) => {
    ;(event.currentTarget as Element).setPointerCapture?.(event.pointerId)
    setSpinning(false)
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

  const onPointerMove = (event: React.PointerEvent) => {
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
    setRotation((r) => ({
      lon: r.lon - bx / sphere.r,
      lat: clampLat(r.lat + by / sphere.r),
    }))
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
        session.apply((ink) => fillScreenMask(ink, mask, sphere, rotation, focusRoll))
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
    setRotation((r) => ({ ...r }))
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

  /** Os pontos que estao na face visivel, ja na posicao da tela. */
  const marks = useMemo(() => {
    if (!showPois || !radius) return []
    return props.pois
      .map((poi) => {
        const [lon, lat] = lonLatOf(poi.x, poi.y, base.width, base.height)
        const p = projectPoint(lon, lat, sphere, rotation, focusRoll)
        return { poi, ...p }
      })
      .filter((m) => m.visible)
  }, [props.pois, showPois, sphere, rotation, base.width, base.height, radius, focusRoll])

  return (
    <div className="globe">
      <div className="globe-bar">
        <strong>{props.world.name}</strong>
        <span className="muted small">
          {((((rotation.lon * 180) / Math.PI + 540) % 360) - 180).toFixed(0)}deg,{' '}
          {((rotation.lat * 180) / Math.PI).toFixed(0)}deg
        </span>
        <div className="spacer" />
        <button
          className={'chip' + (spinning ? ' active' : '')}
          onClick={() => setSpinning((v) => !v)}
        >
          Girar
        </button>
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
            title={body.parentId ? 'O planeta e as luas irmas' : 'As luas deste planeta'}
            onClick={() => setShowSystem((v) => !v)}
          >
            Sistema ({companions.length})
          </button>
        )}
        <button
          className="chip"
          onClick={() => {
            setRotation({ lon: 0, lat: 0.35 })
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
          cursorRef.current = null
          dirtyRef.current = true
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <canvas
          ref={canvasRef}
          style={{ width: size.w, height: size.h }}
          className="globe-canvas"
        />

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

        {marks.map((m) => (
          <button
            key={m.poi.id}
            ref={(node) => {
              if (node) poiRefs.current.set(m.poi.id, node)
              else poiRefs.current.delete(m.poi.id)
            }}
            className="globe-poi"
            style={{ left: m.x, top: m.y }}
            title={m.poi.name + ' - ' + POI_TYPES[m.poi.type].label}
            onClick={(e) => {
              e.stopPropagation()
              props.onSelectPoi(m.poi.id)
            }}
          >
            <span style={{ background: POI_TYPES[m.poi.type].color }} />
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

        {!texture && <p className="muted small globe-hint">Montando o globo...</p>}
      </div>

      <p className="globe-foot muted small">
        {props.editing
          ? 'Pintando na esfera: botao direito ou Espaco + arraste giram, roda aproxima, Ctrl+Z desfaz. Esc volta ao mapa.'
          : 'Arraste para girar, roda do mouse para aproximar. Clique num corpo do ceu para ir ate ele. Esc volta ao mapa.'}
      </p>
    </div>
  )
}
