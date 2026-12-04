import type { Material } from '@valenzia/shared'
import type { BiomeArea, Selection, Territory } from '../types'
import { hexToRgb, type MapBase, type ViewOptions } from './layers'
import { pathData, loopsBounds, type Loop } from './trace'
import { BIOMES } from './biomes'

/**
 * Desenho vetorial do mapa.
 *
 * As mesmas cores e misturas do caminho raster (ver composeInto em layers.ts),
 * so que aplicadas a contornos em vez de pixels: a fronteira sai afiada em
 * qualquer zoom e o traco nao engorda junto com a ampliacao. O chao --
 * materiais e texturas -- vem pronto como imagem; paises, biomas e costa
 * entram por cima, em vetor.
 */

export interface Shape {
  path: Path2D
  /** x0, y0, x1, y1 em coordenadas da imagem. */
  bounds: [number, number, number, number]
  /** O mesmo contorno em texto, para exportar SVG. */
  d: string
  /** Os pontos do contorno, em coordenadas da imagem (o globo os projeta). */
  loops: Loop[]
}

export function toShape(loops: Loop[]): Shape | null {
  const bounds = loopsBounds(loops)
  if (!bounds) return null
  const d = pathData(loops)
  if (!d) return null
  return { path: new Path2D(d), bounds, d, loops }
}

type Rgb = [number, number, number]

const rgb = (c: Rgb, factor = 1) =>
  'rgb(' +
  Math.round(c[0] * factor) +
  ',' +
  Math.round(c[1] * factor) +
  ',' +
  Math.round(c[2] * factor) +
  ')'

/**
 * A cor cheia de um territorio: exatamente a que foi escolhida para ele.
 * (Antes ela entrava 78% sobre o chao, e um pais vermelho sobre terra verde
 * virava laranja.)
 */
export function territoryFill(entity: Territory): Rgb {
  return hexToRgb(entity.color)
}

/** O traco da fronteira de um pais: a cor dele, escurecida. */
export function borderStroke(entity: Territory): string {
  return rgb(territoryFill(entity), 0.45)
}

/** O quanto a cor escurece no contorno da selecao. */
export const SELECT_DARKEN = 0.55

/** A cor do contorno da selecao: a cor do proprio pais (ou bioma), mais escura. */
export function selectionStroke(color: string): string {
  return rgb(hexToRgb(color), SELECT_DARKEN)
}

export interface SceneEntry<T> {
  entity: T
  shape: Shape
}

export interface Scene {
  /** O contorno de tudo que e solido: e onde a costa e riscada. */
  solid: Shape | null
  /** O chao ja pintado, com texturas, em tamanho real. */
  terrain: HTMLCanvasElement | null
  territories: SceneEntry<Territory>[]
  biomes: SceneEntry<BiomeArea>[]
}

export interface DrawOptions {
  base: MapBase
  materials: Material[]
  view: ViewOptions
  /** Zoom em uso: o traco da fronteira tem largura fixa na tela. */
  scale: number
  selection: Selection
  /** Desenha so este territorio, sem fundo nem vizinhos (recorte isolado). */
  only?: number
}

const BORDER_WIDTH = 1.25
/** O contorno da selecao, em pixels de tela. */
const SELECT_WIDTH = 4
/** A linha da costa, em pixels de tela: nao engorda com o zoom. */
const COAST_WIDTH = 1.7
/**
 * De longe o mapa tem costa demais: com a linha cheia, cada ilhota ganha um
 * contorno preto e o conjunto escurece. A tinta entao acompanha o zoom --
 * quase um fantasma no mapa inteiro, firme quando se chega perto.
 */
const COAST_ALPHA_FAR = 0.14
const COAST_ALPHA_NEAR = 0.88
const COAST_ZOOM_FAR = 0.3
const COAST_ZOOM_NEAR = 1.2

export function coastAlpha(scale: number): number {
  const t = (scale - COAST_ZOOM_FAR) / (COAST_ZOOM_NEAR - COAST_ZOOM_FAR)
  const clamped = t < 0 ? 0 : t > 1 ? 1 : t
  // Curva suave: a linha some devagar em vez de apagar de uma vez.
  const eased = clamped * clamped * (3 - 2 * clamped)
  return COAST_ALPHA_FAR + (COAST_ALPHA_NEAR - COAST_ALPHA_FAR) * eased
}
const BIOME_FLAT = 88
const BIOME_HATCH = 65
/** Mesmo passo da hachura raster: faixa de 7 a cada 16, na diagonal. */
const HATCH_STEP = 16
const HATCH_BAND = 7

export function drawScene(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  options: DrawOptions,
): void {
  const { view, scale, only } = options
  const showTerritory = view.mode !== 'biomas'
  const showBiomes = view.mode !== 'politica'
  const hatched = view.mode === 'mista'

  const territories =
    only === undefined
      ? scene.territories
      : scene.territories.filter((t) => t.entity.slot === only)

  // No recorte isolado o pais e a propria moldura: o que estiver fora dele
  // nao pode aparecer, nem o bioma que atravessa a fronteira.
  const clipped = only !== undefined && territories.length > 0
  if (clipped) {
    ctx.save()
    ctx.clip(territories[0].shape.path)
  }

  // O chao (materiais e texturas) e, por cima, a tinta cheia de cada pais.
  const ground = scene.terrain
  if (ground && (only === undefined || clipped)) {
    const smoothing = ctx.imageSmoothingEnabled
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(ground, 0, 0)
    ctx.imageSmoothingEnabled = smoothing
  }

  if (showTerritory || only !== undefined) {
    for (const { entity, shape } of territories) {
      ctx.fillStyle = entity.color
      ctx.fill(shape.path)
    }
  }

  if (showBiomes) {
    for (const { entity, shape } of scene.biomes) {
      const color = BIOMES[entity.type].color
      if (hatched) hatch(ctx, shape, color, BIOME_HATCH / 100)
      else {
        ctx.globalAlpha = BIOME_FLAT / 100
        ctx.fillStyle = color
        ctx.fill(shape.path)
        ctx.globalAlpha = 1
      }
    }
  }

  if (clipped) ctx.restore()

  if (view.showBorders) {
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.lineWidth = BORDER_WIDTH / scale
    for (const { entity, shape } of territories) {
      ctx.strokeStyle = borderStroke(entity)
      ctx.stroke(shape.path)
    }
  }

  const selection = options.selection
  if (only === undefined && selection && selection.kind !== 'poi') {
    const list = selection.kind === 'territory' ? scene.territories : scene.biomes
    const found = list.find((e) => e.entity.slot === selection.slot)
    if (found) drawSelection(ctx, found.shape, entityColor(found.entity), scale)
  }

  // Por ultimo, por cima de tudo: a costa, o contorno do que e solido.
  // Afiada em qualquer zoom, enquanto a imagem do chao viraria degrau.
  // O contorno pode passar por fora do mapa (ver traceCoast): o recorte o
  // esconde ali, e a moldura nunca ganha linha de costa.
  if (scene.solid && only === undefined && view.coastLine !== false) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, options.base.width, options.base.height)
    ctx.clip()
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.lineWidth = COAST_WIDTH / scale
    ctx.strokeStyle = 'rgba(15,15,15,' + coastAlpha(scale).toFixed(3) + ')'
    ctx.stroke(scene.solid.path)
    ctx.restore()
  }
}

/** Quanto a borda do pais levantado anda, em pixels de tela. */
const LIFT_PX = 4.5

/**
 * O pais (ou bioma) sob o mouse, levantado: um pouco maior, com sombra,
 * por cima dos vizinhos. `t` vai de 0 (no chao) a 1 (levantado); quem chama
 * anima. Com `raster`, o miolo vem dessa imagem (durante o arrasto do mapa,
 * quando o vetor nao e desenhado); sem ela, das mesmas camadas do vetor.
 */
export function drawLifted(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  options: DrawOptions,
  target: { kind: 'territory' | 'biome'; slot: number },
  t: number,
  raster?: CanvasImageSource,
): void {
  const list: SceneEntry<Territory | BiomeArea>[] =
    target.kind === 'territory' ? scene.territories : scene.biomes
  const found = list.find((e) => e.entity.slot === target.slot)
  if (!found || t <= 0) return
  const { view, scale, selection } = options
  const { shape, entity } = found
  const [x0, y0, x1, y1] = shape.bounds
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const radius = (Math.max(x1 - x0, y1 - y0) * scale) / 2
  const grow = 1 + Math.min(0.042, Math.max(0.006, LIFT_PX / Math.max(radius, 1))) * t

  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(grow, grow)
  ctx.translate(-cx, -cy)

  // A sombra sai de um preenchimento por baixo; o miolo cobre a tinta dele.
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,' + (0.38 * t).toFixed(3) + ')'
  ctx.shadowBlur = 13 * t
  ctx.shadowOffsetY = 4 * t
  ctx.fillStyle = entityColor(entity)
  ctx.fill(shape.path)
  ctx.restore()

  ctx.save()
  ctx.clip(shape.path)
  if (raster) ctx.drawImage(raster, 0, 0)
  else {
    if (scene.terrain) {
      const smoothing = ctx.imageSmoothingEnabled
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(scene.terrain, 0, 0)
      ctx.imageSmoothingEnabled = smoothing
    }
    const showTerritory = view.mode !== 'biomas'
    const showBiomes = view.mode !== 'politica'
    if (showTerritory) {
      const own = target.kind === 'territory' ? [found] : scene.territories
      for (const e of own) {
        if (!overlaps(e.shape.bounds, shape.bounds)) continue
        ctx.fillStyle = (e.entity as Territory).color
        ctx.fill(e.shape.path)
      }
    }
    if (showBiomes) {
      for (const { entity: b, shape: bs } of scene.biomes) {
        if (!overlaps(bs.bounds, shape.bounds)) continue
        const color = BIOMES[b.type].color
        if (view.mode === 'mista') hatch(ctx, bs, color, BIOME_HATCH / 100)
        else {
          ctx.globalAlpha = BIOME_FLAT / 100
          ctx.fillStyle = color
          ctx.fill(bs.path)
          ctx.globalAlpha = 1
        }
      }
    }
  }
  ctx.restore()

  if (target.kind === 'territory' && view.showBorders) {
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.lineWidth = BORDER_WIDTH / scale
    ctx.strokeStyle = borderStroke(entity as Territory)
    ctx.stroke(shape.path)
  }
  if (selection && selection.kind === target.kind && selection.slot === target.slot) {
    drawSelection(ctx, shape, entityColor(entity), scale)
  }
  ctx.restore()
}

function overlaps(a: Shape['bounds'], b: Shape['bounds']): boolean {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]
}

/** A cor de um pais ou bioma, como aparece no mapa. */
export function entityColor(entity: Territory | BiomeArea): string {
  return 'type' in entity ? BIOMES[entity.type].color : entity.color
}

/**
 * O contorno da selecao: uma faixa por dentro da fronteira, na cor do
 * proprio pais escurecida. Por dentro para nao pintar o vizinho; e um veu por
 * cima mudaria a cor do pais.
 */
export function drawSelection(
  ctx: CanvasRenderingContext2D,
  shape: Shape,
  color: string,
  scale: number,
): void {
  ctx.save()
  ctx.clip(shape.path)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.strokeStyle = selectionStroke(color)
  ctx.lineWidth = (SELECT_WIDTH * 2) / scale
  ctx.stroke(shape.path)
  ctx.restore()
}

/** Faixas diagonais dentro do contorno -- a hachura da visao mista. */
function hatch(
  ctx: CanvasRenderingContext2D,
  shape: Shape,
  color: string,
  alpha: number,
): void {
  const [x0, y0, x1, y1] = shape.bounds
  ctx.save()
  ctx.clip(shape.path)
  ctx.globalAlpha = alpha
  ctx.strokeStyle = color
  // A faixa e medida na perpendicular, dai a divisao pela diagonal.
  ctx.lineWidth = HATCH_BAND / Math.SQRT2
  ctx.lineCap = 'butt'
  ctx.beginPath()
  const first = Math.floor((x0 + y0) / HATCH_STEP) * HATCH_STEP
  const last = Math.ceil((x1 + y1) / HATCH_STEP) * HATCH_STEP
  for (let k = first; k <= last; k += HATCH_STEP) {
    const c = k + HATCH_BAND / 2
    ctx.moveTo(x0 - 1, c - (x0 - 1))
    ctx.lineTo(x1 + 1, c - (x1 + 1))
  }
  ctx.stroke()
  ctx.restore()
}

/** Documento SVG de um recorte -- vetor de verdade, sem perder no zoom. */
export function sceneToSvg(scene: Scene, options: DrawOptions & { only: number }): string {
  const { view, only } = options
  const entry = scene.territories.find((t) => t.entity.slot === only)
  if (!entry) return ''
  const [x0, y0, x1, y1] = entry.shape.bounds
  const w = Math.max(1, Math.ceil(x1 - x0))
  const h = Math.max(1, Math.ceil(y1 - y0))
  const fill = territoryFill(entry.entity)
  const defs: string[] = ['<clipPath id="corte"><path d="' + entry.shape.d + '"/></clipPath>']
  const body: string[] = ['<path d="' + entry.shape.d + '" fill="' + rgb(fill) + '"/>']

  if (view.mode !== 'politica') {
    const step = (HATCH_STEP / Math.SQRT2).toFixed(2)
    const band = (HATCH_BAND / Math.SQRT2).toFixed(2)
    scene.biomes.forEach(({ entity, shape }, i) => {
      const color = BIOMES[entity.type].color
      if (view.mode === 'mista') {
        // A hachura vira um padrao de faixas giradas: o SVG repete sozinho.
        const id = 'hachura' + i
        defs.push(
          '<pattern id="' + id + '" width="' + step + '" height="' + step +
            '" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">' +
            '<rect width="' + band + '" height="' + step + '" fill="' + color +
            '" fill-opacity="' + BIOME_HATCH / 100 + '"/></pattern>',
        )
        body.push('<path d="' + shape.d + '" fill="url(#' + id + ')"/>')
      } else {
        body.push(
          '<path d="' + shape.d + '" fill="' + color + '" fill-opacity="' +
            BIOME_FLAT / 100 + '"/>',
        )
      }
    })
  }

  const border = view.showBorders
    ? '<path d="' + entry.shape.d + '" fill="none" stroke="' + rgb(fill, 0.45) +
      '" stroke-width="1.2" stroke-linejoin="round"/>'
    : ''

  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' +
    x0.toFixed(2) + ' ' + y0.toFixed(2) + ' ' + w + ' ' + h +
    '" width="' + w + '" height="' + h + '">' +
    '<defs>' + defs.join('') + '</defs>' +
    '<g clip-path="url(#corte)">' + body.join('') + '</g>' +
    border +
    '</svg>'
  )
}
