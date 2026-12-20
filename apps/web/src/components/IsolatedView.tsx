import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PHASE_BIT, formatKm2 } from '@valenzia/shared'
import type { BiomeArea, BiomeType, Material, Poi, Road, Territory } from '../types'
import { hexToRgb, rollColumns, seamShift, type MapBase, type ViewMode, type ViewOptions } from '../lib/layers'
import { traceLayer } from '../lib/trace'
import { drawScene, sceneToSvg, strokePath, toShape, type Scene, type SceneEntry } from '../lib/vectorPaint'
import { BIOMES } from '../lib/biomes'
import { POI_TYPES, PoiMark, poiRank } from '../lib/poiTypes'
import { declutterPois } from '../lib/labels'
import { downloadBlob, slug } from '../lib/store'
import { BiomeMix } from './BiomeMix'

interface IsolatedViewProps {
  base: MapBase
  territory: Uint16Array
  biome: Uint16Array
  /** A visao em uso no mapa: o recorte abre igualzinho ao que esta na tela. */
  view: ViewOptions
  materials: Material[]
  /** O chao ja pintado, com texturas; sem ele, as cores vem chapadas. */
  ground: HTMLCanvasElement | null
  /** Area real do territorio. */
  km2: number | null
  entity: Territory
  /** Todos os territorios: os vizinhos aparecem em volta, em cinza. */
  territories: Territory[]
  /** Quem encosta no territorio: as aguas daqui ficam com a cor delas. */
  neighbors: ReadonlySet<number>
  biomes: BiomeArea[]
  /** Pontos que caem dentro deste territorio. */
  pois: Poi[]
  /** As estradas: no recorte aparecem sempre, cortadas na fronteira. */
  roads: Road[]
  onClose: () => void
  onSelectPoi: (id: string) => void
}

/** Limite de ampliacao, para um pais minusculo nao virar uma mancha so. */
const MAX_ZOOM = 12
/** Folga em volta do pais, em fracao do tamanho dele: e onde os vizinhos aparecem. */
const PAD = 0.14

/** O entorno: terra em cinza, agua apagada, fronteiras em cinza escuro. */
const LAND: [number, number, number] = [86, 94, 102]
const WATER: [number, number, number] = [36, 52, 64]
const OUTSIDE = '#0b1016'
const NEIGHBOR_BORDER = 'rgba(18, 24, 30, 0.85)'
const BORDER_PX = 1.2

/** As estradas, como no mapa: tracejado vermelho fino com um halo creme. */
const ROAD_COLOR = '#a3241a'
const ROAD_HALO = 'rgba(255,248,232,0.75)'
const ROAD_PX = 1.3

/**
 * As estradas no recorte, so dentro do territorio (clip). Os pontos ja vem
 * continuos (uma estrada que cruza a emenda passa de W); o recorte girado
 * pede o mesmo giro, e as copias de lado pegam o que sobrou do outro lado.
 */
function drawRoads(
  ctx: CanvasRenderingContext2D,
  roads: Road[],
  clip: Path2D,
  shift: number,
  W: number,
  px: number,
) {
  if (!roads.length) return
  ctx.save()
  ctx.clip(clip)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  for (const off of [-2 * W, -W, 0, W, 2 * W]) {
    for (const road of roads) {
      if (road.points.length < 2) continue
      const path = new Path2D()
      road.points.forEach(([x, y], i) => {
        if (i === 0) path.moveTo(x - shift + off, y)
        else path.lineTo(x - shift + off, y)
      })
      ctx.setLineDash([])
      ctx.strokeStyle = ROAD_HALO
      ctx.lineWidth = ROAD_PX * px + 1.3 * px
      ctx.stroke(path)
      ctx.setLineDash([5 * px, 4 * px])
      ctx.strokeStyle = ROAD_COLOR
      ctx.lineWidth = ROAD_PX * px
      ctx.stroke(path)
    }
  }
  ctx.restore()
}

const rgb = (c: [number, number, number]) => 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'

/** O bioma vizinho em cinza: o tom sai do brilho da cor dele, sem a cor (a categoria). */
function biomeGray(type: BiomeType): string {
  const [r, g, b] = hexToRgb(BIOMES[type].color)
  const lum = 0.299 * r + 0.587 * g + 0.114 * b
  const v = Math.round(66 + lum * 0.3)
  return rgb([v, v + 5, v + 10])
}

type Framing = 'isolado' | 'mapeado'
const FRAMING_KEY = 'valenzia:recorte'
/** Margem em volta do territorio no modo Isolado, em pixels de tela. */
const ISO_MARGIN = 16

function readFraming(): Framing {
  return localStorage.getItem(FRAMING_KEY) === 'isolado' ? 'isolado' : 'mapeado'
}

const MODES: { id: ViewMode; label: string }[] = [
  { id: 'biomas', label: 'Biomas' },
  { id: 'politica', label: 'Política' },
  { id: 'mista', label: 'Mista' },
]

/**
 * O territorio grande e centralizado -- as mesmas cores, hachuras e
 * fronteiras do mapa --, de dois jeitos: Isolado (so ele, como uma peca) ou
 * Mapeado (num recorte do mapa: em volta, os paises vizinhos e os biomas
 * deles em cinza, so para marcar as fronteiras, e as aguas que o banham com
 * a cor delas).
 *
 * O desenho e vetorial: o recorte costuma aparecer bem maior que no mapa, que
 * e justo onde o raster entregaria o degrau do pixel. Exportar (PNG, SVG)
 * leva so o territorio, sem o entorno.
 */
export function IsolatedView(props: IsolatedViewProps) {
  const { base, entity } = props
  const W = base.width
  const H = base.height
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const [mode, setMode] = useState<ViewMode>(props.view.mode)
  const [showPois, setShowPois] = useState(true)
  /** Isolado: so o territorio, como uma peca. Mapeado: num recorte do mapa. */
  const [framing, setFraming] = useState<Framing>(readFraming)
  const chooseFraming = (next: Framing) => {
    setFraming(next)
    localStorage.setItem(FRAMING_KEY, next)
  }
  const [stage, setStage] = useState({ w: 0, h: 0 })

  const view: ViewOptions = { mode, showBorders: props.view.showBorders }

  /**
   * O planeta "girado" para o territorio aparecer junto: um pais que passa
   * pela emenda lateral (metade colada na esquerda, metade na direita) e
   * mostrado como se o mapa comecasse no maior vao vazio entre os pedacos
   * dele -- o leste antes do oeste. Sem vao que valha a pena, shift e 0 e
   * tudo segue como no mapa. Ver seamShift.
   */
  const rolled = useMemo(() => {
    const shift = seamShift(props.territory, W, H, entity.slot)
    let ground = props.ground
    if (shift && ground) {
      const canvas = document.createElement('canvas')
      canvas.width = W
      canvas.height = H
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.drawImage(ground, -shift, 0)
        ctx.drawImage(ground, W - shift, 0)
        ground = canvas
      }
    }
    return {
      shift,
      territory: rollColumns(props.territory, W, shift),
      biome: rollColumns(props.biome, W, shift),
      terrain: rollColumns(base.terrain, W, shift),
      ground,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity.slot, W, H])
  /** Onde um ponto do mapa cai no planeta girado. */
  const rollX = (x: number) => (rolled.shift ? (x - rolled.shift + W) % W : x)

  // Contorna as camadas uma vez, na abertura: a pintura nao muda com o modal
  // aberto, entao nao ha por que refazer isso a cada troca de visao.
  const traced = useMemo(() => {
    const byslot = new Map(props.territories.map((t) => [t.slot, t]))
    const territories: SceneEntry<Territory>[] = []
    for (const [slot, loops] of traceLayer(rolled.territory, W, H)) {
      const found = byslot.get(slot)
      const s = toShape(loops)
      if (found && s) territories.push({ entity: found, shape: s })
    }
    const biomes: SceneEntry<BiomeArea>[] = []
    for (const [slot, loops] of traceLayer(rolled.biome, W, H)) {
      const found = props.biomes.find((b) => b.slot === slot)
      const s = toShape(loops)
      if (found && s) biomes.push({ entity: found, shape: s })
    }
    return { territories, biomes }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rolled, W, H])

  /** O territorio sozinho, como o recorte sempre foi: e o que se exporta. */
  const scene: Scene | null = useMemo(() => {
    const own = traced.territories.find((e) => e.entity.slot === entity.slot)
    if (!own) return null
    // O recorte ja tem o proprio contorno; a linha da costa seria redundante.
    return { solid: null, terrain: rolled.ground, territories: [own], biomes: traced.biomes }
  }, [traced, rolled, entity.slot])

  const bounds = scene?.territories[0].shape.bounds ?? [0, 0, 1, 1]
  const width = Math.max(1, bounds[2] - bounds[0])
  const height = Math.max(1, bounds[3] - bounds[1])

  // Mede a area util do modal: o recorte ocupa toda ela.
  useLayoutEffect(() => {
    const node = stageRef.current
    if (!node) return
    const observer = new ResizeObserver(([rect]) => {
      setStage({ w: rect.contentRect.width, h: rect.contentRect.height })
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  /**
   * O pedaco do mapa na tela, em pixels do mapa: o pais inteiro com uma
   * folga, esticado ate encher o palco. Na vertical ele nao passa dos polos
   * (a nao ser que o palco seja mais alto que o mapa todo).
   */
  const frame = useMemo(() => {
    if (!stage.w || !stage.h) return null
    if (framing === 'isolado') {
      // So o territorio, encaixado no palco com uma margem.
      const scale = Math.min(
        MAX_ZOOM,
        Math.max(1, stage.w - 2 * ISO_MARGIN) / width,
        Math.max(1, stage.h - 2 * ISO_MARGIN) / height,
      )
      return { x0: bounds[0], y0: bounds[1], w: width, h: height, scale }
    }
    const scale = Math.min(MAX_ZOOM, stage.w / (width * (1 + 2 * PAD)), stage.h / (height * (1 + 2 * PAD)))
    const w = stage.w / scale
    const h = stage.h / scale
    const cy = (bounds[1] + bounds[3]) / 2
    let y0 = cy - h / 2
    if (h < H) y0 = Math.min(H - h, Math.max(0, y0))
    return { x0: (bounds[0] + bounds[2]) / 2 - w / 2, y0, w, h, scale }
  }, [stage, width, height, bounds, H, framing])

  /**
   * O chao sem dono (terra ou agua que nenhum territorio pegou), em raster,
   * so no pedaco da tela: e o fundo do entorno. Por cima vem tudo em vetor.
   */
  const backdrop = useMemo(() => {
    if (!frame || framing === 'isolado') return null
    const x0 = Math.floor(frame.x0)
    const y0 = Math.max(0, Math.floor(frame.y0))
    const x1 = Math.ceil(frame.x0 + frame.w)
    const y1 = Math.min(H, Math.ceil(frame.y0 + frame.h))
    const step = Math.max(1, Math.ceil((x1 - x0) / 2048))
    const w = Math.max(1, Math.ceil((x1 - x0) / step))
    const h = Math.max(1, Math.ceil((y1 - y0) / step))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    const img = ctx.createImageData(w, h)
    const px = img.data
    for (let j = 0; j < h; j++) {
      const y = Math.min(H - 1, y0 + j * step)
      for (let i = 0; i < w; i++) {
        const x = (((x0 + i * step) % W) + W) % W
        const wet = (base.phaseBit[rolled.terrain[y * W + x]] & PHASE_BIT.liquid) !== 0
        const c = wet ? WATER : LAND
        const k = (j * w + i) * 4
        px[k] = c[0]
        px[k + 1] = c[1]
        px[k + 2] = c[2]
        px[k + 3] = 255
      }
    }
    ctx.putImageData(img, 0, 0)
    return { canvas, x: x0, y: y0, w: w * step, h: h * step }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame, rolled, W, H, framing])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !scene || !frame) return
    const dpr = window.devicePixelRatio || 1
    const t = frame.scale * dpr
    canvas.width = Math.round(frame.w * t)
    canvas.height = Math.round(frame.h * t)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)

    if (framing === 'isolado') {
      // O jeito de antes: so o territorio, sem fundo (o xadrez aparece em volta).
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.setTransform(t, 0, 0, t, -frame.x0 * t, -frame.y0 * t)
      drawScene(ctx, scene, {
        base,
        materials: props.materials,
        view,
        scale: t,
        selection: null,
        only: entity.slot,
      })
      drawRoads(ctx, props.roads, scene.territories[0].shape.path, rolled.shift, W, dpr / t)
      return
    }

    ctx.fillStyle = OUTSIDE
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.setTransform(t, 0, 0, t, -frame.x0 * t, -frame.y0 * t)

    // O entorno. O mapa da a volta: perto da emenda, a outra ponta aparece.
    if (backdrop) {
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(backdrop.canvas, backdrop.x, backdrop.y, backdrop.w, backdrop.h)
    }
    const fx0 = frame.x0
    const fx1 = frame.x0 + frame.w
    const fy0 = frame.y0
    const fy1 = frame.y0 + frame.h
    const shades = mode !== 'politica'
    for (const off of [-W, 0, W]) {
      if (fx1 < off || fx0 > off + W) continue
      const seen = (b: [number, number, number, number]) =>
        b[0] + off <= fx1 && b[2] + off >= fx0 && b[1] <= fy1 && b[3] >= fy0
      ctx.save()
      ctx.translate(off, 0)
      for (const { entity: o, shape } of traced.territories) {
        if (o.slot === entity.slot || !seen(shape.bounds)) continue
        if (o.kind === 'sea') ctx.fillStyle = props.neighbors.has(o.slot) ? o.color : rgb(WATER)
        else ctx.fillStyle = rgb(LAND)
        ctx.fill(shape.path)
      }
      if (shades) {
        for (const { entity: b, shape } of traced.biomes) {
          if (!seen(shape.bounds)) continue
          ctx.fillStyle = biomeGray(b.type)
          ctx.fill(shape.path)
        }
      }
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.lineWidth = BORDER_PX / frame.scale
      ctx.strokeStyle = NEIGHBOR_BORDER
      for (const { entity: o, shape } of traced.territories) {
        if (o.kind === 'sea' || o.slot === entity.slot || !seen(shape.bounds)) continue
        ctx.stroke(strokePath(shape, W))
      }
      ctx.restore()
    }

    // O territorio, por cima, com uma sombra que o descola do entorno.
    const own = scene.territories[0].shape.path
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.6)'
    ctx.shadowBlur = 16 * dpr
    ctx.shadowOffsetY = 4 * dpr
    ctx.fillStyle = entity.color
    ctx.fill(own)
    ctx.restore()
    drawScene(ctx, scene, {
      base,
      materials: props.materials,
      view,
      scale: t,
      selection: null,
      only: entity.slot,
    })
    drawRoads(ctx, props.roads, own, rolled.shift, W, dpr / t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, frame, backdrop, traced, mode, framing, props.view.showBorders, base, entity.slot, props.roads])

  /**
   * A mistura de biomas dentro das fronteiras, por tipo, lida da pintura. Cada
   * linha pesa pela area real (o pixel encolhe rumo aos polos), para bater com
   * as porcentagens da ficha.
   */
  const mix = useMemo(() => {
    const byType = new Map<BiomeType, number>()
    const areas = new Set<number>()
    let total = 0
    const x0 = Math.max(0, Math.floor(bounds[0]))
    const y0 = Math.max(0, Math.floor(bounds[1]))
    const x1 = Math.min(W - 1, Math.ceil(bounds[2]))
    const y1 = Math.min(H - 1, Math.ceil(bounds[3]))
    const types = new Map(props.biomes.map((b) => [b.slot, b.type]))
    for (let y = y0; y <= y1; y++) {
      const row = y * W
      const weight = Math.cos(((y + 0.5) / H - 0.5) * Math.PI)
      for (let x = x0; x <= x1; x++) {
        if (rolled.territory[row + x] !== entity.slot) continue
        total += weight
        const type = types.get(rolled.biome[row + x])
        if (!type) continue
        areas.add(rolled.biome[row + x])
        byType.set(type, (byType.get(type) ?? 0) + weight)
      }
    }
    return { mix: [...byType], total, areas: areas.size }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rolled, props.biomes, W, H])

  /** PNG no dobro do tamanho do recorte: nitido sem virar arquivo gigante. */
  const savePng = () => {
    if (!scene) return
    const factor = 2
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(width * factor)
    canvas.height = Math.round(height * factor)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(factor, 0, 0, factor, -bounds[0] * factor, -bounds[1] * factor)
    drawScene(ctx, scene, {
      base,
      materials: props.materials,
      view,
      scale: factor,
      selection: null,
      only: entity.slot,
    })
    canvas.toBlob((blob) => {
      if (blob) downloadBlob(blob, slug(entity.name) + '.png')
    })
  }

  const saveSvg = () => {
    if (!scene) return
    const svg = sceneToSvg(scene, {
      base,
      materials: props.materials,
      view,
      scale: 1,
      selection: null,
      only: entity.slot,
    })
    downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), slug(entity.name) + '.svg')
  }


  /**
   * Os pontos no recorte, com o simbolo de atlas. Os que se encostam: fica o
   * mais importante, e o nome dele diz quantos estao ali ("+N").
   */
  const isoPois = (() => {
    if (!showPois || !frame) return null
    const at = props.pois.map((poi) => ({
      poi,
      x: (rollX(poi.x) - frame.x0) * frame.scale,
      y: (poi.y - frame.y0) * frame.scale,
    }))
    const { kept, hidden } = declutterPois(
      at.map((a) => ({
        id: a.poi.id,
        x: a.x,
        y: a.y,
        half: POI_TYPES[a.poi.type].size / 2,
        rank: poiRank(a.poi.type),
        selected: false,
      })),
    )
    const names = new Map(props.pois.map((p) => [p.id, p.name]))
    return at
      .filter((a) => kept.has(a.poi.id))
      .map((a) => ({ ...a, more: (hidden.get(a.poi.id) ?? []).map((id) => names.get(id) ?? '') }))
  })()
  return (
    <div className="iso-backdrop" onPointerDown={props.onClose}>
      <div
        className="iso-modal"
        role="dialog"
        aria-label={'Recorte de ' + entity.name}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <header className="iso-head">
          <span className="dot" style={{ background: entity.color }} />
          <strong>{entity.name}</strong>
          <span className="muted small">
            {props.km2 ? formatKm2(props.km2) + ' · ' : ''}
            {Math.round(width)} x {Math.round(height)} px
          </span>
          <div className="spacer" />

          <div className="segmented" role="group" aria-label="Enquadramento">
            <button
              className={framing === 'isolado' ? 'active' : ''}
              title="Só o território, sem vizinhos nem mar (como sai no PNG)"
              onClick={() => chooseFraming('isolado')}
            >
              Isolado
            </button>
            <button
              className={framing === 'mapeado' ? 'active' : ''}
              title="Num recorte do mapa: vizinhos em cinza, as águas que o banham"
              onClick={() => chooseFraming('mapeado')}
            >
              Mapeado
            </button>
          </div>

          <div className="segmented">
            {MODES.map((m) => (
              <button key={m.id} className={mode === m.id ? 'active' : ''} onClick={() => setMode(m.id)}>
                {m.label}
              </button>
            ))}
          </div>

          <button className={'chip' + (showPois ? ' active' : '')} onClick={() => setShowPois((v) => !v)}>
            Pontos
          </button>
          <button className="chip" onClick={savePng} title="Só o território, sem o entorno">
            PNG
          </button>
          <button className="chip" onClick={saveSvg} title="Só o território, em vetor: sem perder no zoom">
            SVG
          </button>
          <button className="icon-button" title="Fechar (Esc)" onClick={props.onClose}>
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
        </header>

        <div className="iso-stage" ref={stageRef}>
          {!scene && <p className="muted small">Este território ainda não tem pintura.</p>}
          {scene && (
            <div
              className={'iso-frame' + (framing === 'isolado' ? ' iso-frame--isolado' : '')}
              style={{
                width: frame ? frame.w * frame.scale : 0,
                height: frame ? frame.h * frame.scale : 0,
                opacity: frame ? 1 : 0,
              }}
            >
              <canvas ref={canvasRef} style={{ width: '100%', height: '100%' }} />

              {isoPois?.map(({ poi, x, y, more }) => (
                <button
                  key={poi.id}
                  className="iso-poi"
                  style={{ left: x, top: y }}
                  title={POI_TYPES[poi.type].label + (more.length ? ' · também aqui: ' + more.join(', ') : '')}
                  onClick={() => props.onSelectPoi(poi.id)}
                >
                  <PoiMark type={poi.type} />
                  <span className={'iso-poi-name' + (poi.type === 'capital' ? ' iso-poi-name--capital' : '')}>
                    {poi.name}
                    {more.length > 0 && <span className="iso-poi-more">+{more.length}</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {mix.mix.length > 0 && (
          <footer className="iso-foot">
            <BiomeMix mix={mix.mix} whole={mix.total} areas={mix.areas} up />
          </footer>
        )}
      </div>
    </div>
  )
}
