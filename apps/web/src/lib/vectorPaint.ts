import type { Material } from "@valenzia/shared";
import type { BiomeArea, Region, Selection, Territory } from "../types";
import { hexToRgb, type MapBase, type ViewOptions } from "./layers";
import { pathData, loopsBounds, type Loop } from "./trace";
import { BIOMES } from "./biomes";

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
  path: Path2D;
  /** x0, y0, x1, y1 em coordenadas da imagem. */
  bounds: [number, number, number, number];
  /** O mesmo contorno em texto, para exportar SVG. */
  d: string;
  /** Os pontos do contorno, em coordenadas da imagem (o globo os projeta). */
  loops: Loop[];
}

export function toShape(loops: Loop[]): Shape | null {
  const bounds = loopsBounds(loops);
  if (!bounds) return null;
  const d = pathData(loops);
  if (!d) return null;
  return { path: new Path2D(d), bounds, d, loops };
}

const strokeCache = new WeakMap<Shape, Path2D>();

/**
 * O contorno para riscar: o mesmo da forma, menos os trechos que correm pelas
 * laterais do mapa. Ali o mapa da a volta (a direita encosta na esquerda), entao
 * o pais continua do outro lado e a emenda nao e fronteira -- como no globo.
 */
export function strokePath(shape: Shape, width: number): Path2D {
  const cached = strokeCache.get(shape);
  if (cached) return cached;
  const E = 0.01;
  const seam = (ax: number, bx: number) =>
    (ax <= E && bx <= E) || (ax >= width - E && bx >= width - E);
  let path = shape.path;
  const pieces = new Path2D();
  let cut = false;
  for (const ring of shape.loops) {
    const n = ring.length / 2;
    // Comeca logo depois de um trecho na emenda, para nao partir um traco no meio.
    let start = -1;
    for (let i = 0; i < n; i++) {
      const j = (i + n - 1) % n;
      if (seam(ring[j * 2], ring[i * 2])) {
        start = i;
        break;
      }
    }
    if (start < 0) {
      pieces.moveTo(ring[0], ring[1]);
      for (let i = 1; i < n; i++) pieces.lineTo(ring[i * 2], ring[i * 2 + 1]);
      pieces.closePath();
      continue;
    }
    cut = true;
    let pen = false;
    for (let m = 1; m <= n; m++) {
      const i = (start + m) % n;
      const j = (start + m - 1) % n;
      if (seam(ring[j * 2], ring[i * 2])) {
        pen = false;
        continue;
      }
      if (!pen) pieces.moveTo(ring[j * 2], ring[j * 2 + 1]);
      pieces.lineTo(ring[i * 2], ring[i * 2 + 1]);
      pen = true;
    }
  }
  if (cut) path = pieces;
  strokeCache.set(shape, path);
  return path;
}

type Rgb = [number, number, number];

const rgb = (c: Rgb, factor = 1) =>
  "rgb(" +
  Math.round(c[0] * factor) +
  "," +
  Math.round(c[1] * factor) +
  "," +
  Math.round(c[2] * factor) +
  ")";

/**
 * A cor cheia de um territorio: exatamente a que foi escolhida para ele.
 * (Antes ela entrava 78% sobre o chao, e um pais vermelho sobre terra verde
 * virava laranja.)
 */
export function territoryFill(entity: Territory): Rgb {
  return hexToRgb(entity.color);
}

/**
 * Mar nao tem traco de fronteira: a agua continua de um mar para o outro, e a
 * costa ja e riscada. A borda dele so aparece selecionado.
 */
export function hasBorder(entity: Territory): boolean {
  return entity.kind !== "sea";
}

/** O traco da fronteira de um pais: a cor dele, escurecida. */
export function borderStroke(entity: Territory): string {
  return rgb(territoryFill(entity), 0.45);
}

/** O quanto a cor escurece no contorno da selecao. */
export const SELECT_DARKEN = 0.55;

/** A cor do contorno da selecao: a cor do proprio pais (ou bioma), mais escura. */
export function selectionStroke(color: string): string {
  return rgb(hexToRgb(color), SELECT_DARKEN);
}

export interface SceneEntry<T> {
  entity: T;
  shape: Shape;
}

export interface Scene {
  /** O contorno de tudo que e solido: e onde a costa e riscada. */
  solid: Shape | null;
  /** O chao ja pintado, com texturas, em tamanho real. */
  terrain: HTMLCanvasElement | null;
  territories: SceneEntry<Territory>[];
  biomes: SceneEntry<BiomeArea>[];
}

export interface DrawOptions {
  base: MapBase;
  materials: Material[];
  view: ViewOptions;
  /** Zoom em uso: o traco da fronteira tem largura fixa na tela. */
  scale: number;
  selection: Selection;
  /** Desenha so este territorio, sem fundo nem vizinhos (recorte isolado). */
  only?: number;
  /** Territorios que nao entram de longe (rios, lagoas: ver hiddenWater). */
  hidden?: ReadonlySet<number> | null;
  /**
   * De longe, o rio dentro de um pais so e tapado com a cor do pais: sem isso
   * a costa e a fronteira (largura fixa na tela) desenhariam as duas margens.
   */
  cover?: ReadonlyMap<number, string> | null;
  /**
   * O desenho por cima do mapa (a sombra do relevo, a vista do modo Relevo),
   * no tamanho do mapa. O mapa o desenha por conta propria; aqui ele entra
   * so no pais levantado, que senao subiria sem relevo.
   */
  overlay?: { canvas: CanvasImageSource; alpha: number } | null;
  /** Na visao Regioes: os contornos do nivel em uso. */
  regions?: SceneEntry<Region>[] | null;
}

const BORDER_WIDTH = 1.25;
/** Visao Regioes: o chao sem regiao, cor de pergaminho. */
const REGION_PAPER = "#efe5cf";
/** As fronteiras dos paises por baixo das regioes: finas e apagadas. */
const REGION_COUNTRY_BORDER = "rgba(70,60,45,0.32)";
const REGION_COUNTRY_WIDTH = 0.8;
/** A fronteira das regioes, firme. */
const REGION_BORDER_WIDTH = 1.6;
/** O contorno da selecao, em pixels de tela. */
const SELECT_WIDTH = 4;
/** A linha da costa, em pixels de tela: nao engorda com o zoom. */
const COAST_WIDTH = 1.7;
/**
 * De longe o mapa tem costa demais: com a linha cheia, cada ilhota ganha um
 * contorno preto e o conjunto escurece. A tinta entao acompanha o zoom --
 * quase um fantasma no mapa inteiro, firme quando se chega perto.
 */
const COAST_ALPHA_FAR = 0.14;
const COAST_ALPHA_NEAR = 0.88;
const COAST_ZOOM_FAR = 0.3;
const COAST_ZOOM_NEAR = 1.2;

export function coastAlpha(scale: number): number {
  const t = (scale - COAST_ZOOM_FAR) / (COAST_ZOOM_NEAR - COAST_ZOOM_FAR);
  const clamped = t < 0 ? 0 : t > 1 ? 1 : t;
  // Curva suave: a linha some devagar em vez de apagar de uma vez.
  const eased = clamped * clamped * (3 - 2 * clamped);
  return COAST_ALPHA_FAR + (COAST_ALPHA_NEAR - COAST_ALPHA_FAR) * eased;
}
const BIOME_FLAT = 88;
const BIOME_HATCH = 65;
/** Mesmo passo da hachura raster: faixa de 7 a cada 16, na diagonal. */
const HATCH_STEP = 16;
const HATCH_BAND = 7;

export function drawScene(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  options: DrawOptions,
): void {
  const { view, scale, only } = options;
  if (view.mode === "regioes" && only === undefined) {
    drawRegionScene(ctx, scene, options);
    return;
  }
  const showTerritory = view.mode !== "biomas";
  const showBiomes = view.mode !== "politica" && view.mode !== "regioes";
  const hatched = view.mode === "mista";

  const territories =
    only === undefined
      ? scene.territories
      : scene.territories.filter((t) => t.entity.slot === only);

  // No recorte isolado o pais e a propria moldura: o que estiver fora dele
  // nao pode aparecer, nem o bioma que atravessa a fronteira.
  const clipped = only !== undefined && territories.length > 0;
  if (clipped) {
    ctx.save();
    ctx.clip(territories[0].shape.path);
  }

  // O chao (materiais e texturas) e, por cima, a tinta cheia de cada pais.
  const ground = scene.terrain;
  if (ground && (only === undefined || clipped)) {
    const smoothing = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(ground, 0, 0);
    ctx.imageSmoothingEnabled = smoothing;
  }

  if (showTerritory || only !== undefined) {
    const hidden = options.hidden;
    for (const { entity, shape } of territories) {
      if (hidden?.has(entity.slot)) continue;
      ctx.fillStyle = entity.color;
      ctx.fill(shape.path);
    }
  }

  if (showBiomes) {
    for (const { entity, shape } of scene.biomes) {
      const color = BIOMES[entity.type].color;
      if (hatched) hatch(ctx, shape, color, BIOME_HATCH / 100);
      else {
        ctx.globalAlpha = BIOME_FLAT / 100;
        ctx.fillStyle = color;
        ctx.fill(shape.path);
        ctx.globalAlpha = 1;
      }
    }
  }

  if (clipped) ctx.restore();

  if (view.showBorders) {
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.lineWidth = BORDER_WIDTH / scale;
    for (const { entity, shape } of territories) {
      if (!hasBorder(entity)) continue;
      ctx.strokeStyle = borderStroke(entity);
      ctx.stroke(strokePath(shape, options.base.width));
    }
  }

  const selection = options.selection;
  if (
    only === undefined &&
    (selection?.kind === "territory" || selection?.kind === "biome")
  ) {
    const list =
      selection.kind === "territory" ? scene.territories : scene.biomes;
    const found = list.find((e) => e.entity.slot === selection.slot);
    if (found)
      drawSelection(
        ctx,
        found.shape,
        entityColor(found.entity),
        scale,
        options.base.width,
      );
  }

  // Por ultimo, por cima de tudo: a costa, o contorno do que e solido.
  // Afiada em qualquer zoom, enquanto a imagem do chao viraria degrau.
  // O contorno pode passar por fora do mapa (ver traceCoast): o recorte o
  // esconde ali, e a moldura nunca ganha linha de costa.
  if (scene.solid && only === undefined && view.coastLine !== false) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, options.base.width, options.base.height);
    ctx.clip();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.lineWidth = COAST_WIDTH / scale;
    ctx.strokeStyle = "rgba(15,15,15," + coastAlpha(scale).toFixed(3) + ")";
    ctx.stroke(scene.solid.path);
    ctx.restore();
  }

  // Por cima ate da costa: o rio miudo some de longe, margens inclusive.
  const cover = options.cover;
  if (cover && cover.size && only === undefined) {
    const shapes = new Map(
      scene.territories.map((e) => [e.entity.slot, e.shape]),
    );
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.lineWidth = (COAST_WIDTH + 1.4) / scale;
    for (const [slot, color] of cover) {
      const shape = shapes.get(slot);
      if (!shape) continue;
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      ctx.fill(shape.path);
      ctx.stroke(shape.path);
    }
  }
}

/**
 * A visao Regioes, como um mapa-mundi: chao em pergaminho, as aguas com a
 * cor delas, cada regiao do nivel em uso com a sua cor clara, as fronteiras
 * dos paises finas por baixo e as das regioes firmes por cima.
 */
function drawRegionScene(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  options: DrawOptions,
): void {
  const { scale, base } = options;
  if (scene.terrain) {
    const smoothing = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(scene.terrain, 0, 0);
    ctx.imageSmoothingEnabled = smoothing;
  }
  if (scene.solid) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, base.width, base.height);
    ctx.clip();
    ctx.fillStyle = REGION_PAPER;
    ctx.fill(scene.solid.path);
    ctx.restore();
  }
  const hidden = options.hidden;
  for (const { entity, shape } of scene.territories) {
    if (entity.kind === "country" || hidden?.has(entity.slot)) continue;
    ctx.fillStyle = entity.color;
    ctx.fill(shape.path);
  }
  const regions = options.regions ?? [];
  ctx.globalAlpha = 0.92;
  for (const { entity, shape } of regions) {
    ctx.fillStyle = entity.color;
    ctx.fill(shape.path);
  }
  ctx.globalAlpha = 1;

  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (options.view.showBorders) {
    ctx.lineWidth = REGION_COUNTRY_WIDTH / scale;
    ctx.strokeStyle = REGION_COUNTRY_BORDER;
    for (const { entity, shape } of scene.territories) {
      if (entity.kind !== "country") continue;
      ctx.stroke(strokePath(shape, base.width));
    }
  }
  ctx.lineWidth = REGION_BORDER_WIDTH / scale;
  for (const { entity, shape } of regions) {
    ctx.strokeStyle = rgb(hexToRgb(entity.color), 0.5);
    ctx.stroke(strokePath(shape, base.width));
  }

  const selection = options.selection;
  if (selection?.kind === "region") {
    const found = regions.find((e) => e.entity.slot === selection.slot);
    if (found)
      drawSelection(ctx, found.shape, found.entity.color, scale, base.width);
  }

  if (scene.solid && options.view.coastLine !== false) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, base.width, base.height);
    ctx.clip();
    ctx.lineWidth = COAST_WIDTH / scale;
    ctx.strokeStyle = "rgba(15,15,15," + coastAlpha(scale).toFixed(3) + ")";
    ctx.stroke(scene.solid.path);
    ctx.restore();
  }
}

/** Quanto a borda do pais levantado cresce, em pixels de tela. */
const LIFT_PX = 3;
/** Quanto o pais levantado sobe, em pixels de tela: embaixo aparece o chao preto. */
const RISE_PX = 5;
/** O chao que o pais deixa ao subir: preto, como a sombra de uma peca erguida. */
const HOLE_ALPHA = 0.92;

/**
 * O pais (ou bioma) sob o mouse, levantado: um pouco maior, com sombra,
 * por cima dos vizinhos. `t` vai de 0 (no chao) a 1 (levantado); quem chama
 * anima. Com `raster`, o miolo vem dessa imagem (durante o arrasto do mapa,
 * quando o vetor nao e desenhado); sem ela, das mesmas camadas do vetor.
 *
 * Em duas fases: primeiro a sombra de todas as copias, depois o corpo --
 * assim a sombra de uma metade nao escurece a outra. Um pais que cruza a
 * emenda sobe em duas metades, cada uma em volta do mesmo centro (na emenda),
 * e as duas se encontram certinho quando o mapa se repete ao lado.
 */
export function drawLifted(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  options: DrawOptions,
  target: { kind: "territory" | "biome"; slot: number },
  t: number,
  phase: "shadow" | "body",
  raster?: CanvasImageSource,
): void {
  const list: SceneEntry<Territory | BiomeArea>[] =
    target.kind === "territory" ? scene.territories : scene.biomes;
  const found = list.find((e) => e.entity.slot === target.slot);
  if (!found || t <= 0) return;
  const W = options.base.width;
  for (const piece of liftPieces(found.shape, W)) {
    ctx.save();
    if (piece.clip) {
      ctx.beginPath();
      ctx.rect(piece.clip[0], -1e5, piece.clip[1] - piece.clip[0], 2e5);
      ctx.clip();
    }
    if (phase === "shadow") {
      // O lugar de onde ele saiu, no chao: preto. Fica a vista embaixo e nos
      // lados de baixo, porque o pais sobe mais do que cresce.
      ctx.fillStyle = "rgba(0,0,0," + (HOLE_ALPHA * t).toFixed(3) + ")";
      ctx.fill(found.shape.path);
    }
    const radius = (piece.extent * options.scale) / 2;
    const grow =
      1 + Math.min(0.03, Math.max(0.004, LIFT_PX / Math.max(radius, 1))) * t;
    const rise = (RISE_PX * t) / options.scale;
    ctx.translate(piece.cx, piece.cy - rise);
    ctx.scale(grow, grow);
    ctx.translate(-piece.cx, -piece.cy);
    if (phase === "shadow") liftShadow(ctx, found, t);
    else liftBody(ctx, scene, options, found, target, raster);
    ctx.restore();
  }
}

interface LiftPiece {
  cx: number;
  cy: number;
  /** O lado maior, em pixels do mapa: quanto maior, menos ele cresce. */
  extent: number;
  /** Faixa de x desta metade (pais na emenda); null = a forma inteira. */
  clip: [number, number] | null;
}

const pieceCache = new WeakMap<Shape, LiftPiece[]>();

function liftPieces(shape: Shape, width: number): LiftPiece[] {
  const cached = pieceCache.get(shape);
  if (cached) return cached;
  const [x0, y0, x1, y1] = shape.bounds;
  const cy = (y0 + y1) / 2;
  let pieces: LiftPiece[];
  if (x0 > 0.5 || x1 < width - 0.5) {
    pieces = [
      { cx: (x0 + x1) / 2, cy, extent: Math.max(x1 - x0, y1 - y0), clip: null },
    ];
  } else {
    // Encosta nas duas laterais: mede a largura dando a volta pela emenda.
    let leftMax = 0;
    let rightMin = width;
    for (const ring of shape.loops) {
      for (let i = 0; i < ring.length; i += 2) {
        const x = ring[i];
        if (x < width / 2) leftMax = Math.max(leftMax, x);
        else rightMin = Math.min(rightMin, x);
      }
    }
    const span = leftMax + (width - rightMin);
    const extent = Math.max(Math.min(span, width), y1 - y0);
    // O centro, contando a partir da metade da direita (pode passar de width).
    const cx = rightMin + span / 2;
    const half = width / 2;
    pieces = [
      { cx, cy, extent, clip: [half, half + 2 * width] },
      { cx: cx - width, cy, extent, clip: [half - 2 * width, half] },
    ];
  }
  pieceCache.set(shape, pieces);
  return pieces;
}

function liftShadow(
  ctx: CanvasRenderingContext2D,
  found: SceneEntry<Territory | BiomeArea>,
  t: number,
) {
  ctx.shadowColor = "rgba(0,0,0," + (0.38 * t).toFixed(3) + ")";
  ctx.shadowBlur = 13 * t;
  ctx.shadowOffsetY = 4 * t;
  ctx.fillStyle = entityColor(found.entity);
  ctx.fill(found.shape.path);
}

function liftBody(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  options: DrawOptions,
  found: SceneEntry<Territory | BiomeArea>,
  target: { kind: "territory" | "biome"; slot: number },
  raster?: CanvasImageSource,
) {
  const { view, scale, selection } = options;
  const { shape, entity } = found;
  ctx.save();
  ctx.clip(shape.path);
  if (raster) ctx.drawImage(raster, 0, 0);
  else {
    if (scene.terrain) {
      const smoothing = ctx.imageSmoothingEnabled;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(scene.terrain, 0, 0);
      ctx.imageSmoothingEnabled = smoothing;
    }
    const showTerritory = view.mode !== "biomas";
    const showBiomes = view.mode !== "politica" && view.mode !== "regioes";
    if (showTerritory) {
      const own = target.kind === "territory" ? [found] : scene.territories;
      for (const e of own) {
        if (!overlaps(e.shape.bounds, shape.bounds)) continue;
        ctx.fillStyle = (e.entity as Territory).color;
        ctx.fill(e.shape.path);
      }
    }
    if (showBiomes) {
      for (const { entity: b, shape: bs } of scene.biomes) {
        if (!overlaps(bs.bounds, shape.bounds)) continue;
        const color = BIOMES[b.type].color;
        if (view.mode === "mista") hatch(ctx, bs, color, BIOME_HATCH / 100);
        else {
          ctx.globalAlpha = BIOME_FLAT / 100;
          ctx.fillStyle = color;
          ctx.fill(bs.path);
          ctx.globalAlpha = 1;
        }
      }
    }
  }
  // O relevo sobe junto com o pais.
  if (options.overlay) {
    ctx.globalAlpha = options.overlay.alpha;
    ctx.drawImage(options.overlay.canvas, 0, 0);
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  if (
    target.kind === "territory" &&
    view.showBorders &&
    hasBorder(entity as Territory)
  ) {
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.lineWidth = BORDER_WIDTH / scale;
    ctx.strokeStyle = borderStroke(entity as Territory);
    ctx.stroke(strokePath(shape, options.base.width));
  }
  if (
    selection &&
    selection.kind === target.kind &&
    selection.slot === target.slot
  ) {
    drawSelection(ctx, shape, entityColor(entity), scale, options.base.width);
  }
}

function overlaps(a: Shape["bounds"], b: Shape["bounds"]): boolean {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
}

/** A cor de um pais ou bioma, como aparece no mapa. */
export function entityColor(entity: Territory | BiomeArea): string {
  return "type" in entity ? BIOMES[entity.type].color : entity.color;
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
  mapWidth: number,
): void {
  ctx.save();
  ctx.clip(shape.path);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = selectionStroke(color);
  ctx.lineWidth = (SELECT_WIDTH * 2) / scale;
  ctx.stroke(strokePath(shape, mapWidth));
  ctx.restore();
}

/** Faixas diagonais dentro do contorno -- a hachura da visao mista. */
function hatch(
  ctx: CanvasRenderingContext2D,
  shape: Shape,
  color: string,
  alpha: number,
): void {
  const [x0, y0, x1, y1] = shape.bounds;
  ctx.save();
  ctx.clip(shape.path);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  // A faixa e medida na perpendicular, dai a divisao pela diagonal.
  ctx.lineWidth = HATCH_BAND / Math.SQRT2;
  ctx.lineCap = "butt";
  ctx.beginPath();
  const first = Math.floor((x0 + y0) / HATCH_STEP) * HATCH_STEP;
  const last = Math.ceil((x1 + y1) / HATCH_STEP) * HATCH_STEP;
  for (let k = first; k <= last; k += HATCH_STEP) {
    const c = k + HATCH_BAND / 2;
    ctx.moveTo(x0 - 1, c - (x0 - 1));
    ctx.lineTo(x1 + 1, c - (x1 + 1));
  }
  ctx.stroke();
  ctx.restore();
}

/** Documento SVG de um recorte -- vetor de verdade, sem perder no zoom. */
export function sceneToSvg(
  scene: Scene,
  options: DrawOptions & { only: number },
): string {
  const { view, only } = options;
  const entry = scene.territories.find((t) => t.entity.slot === only);
  if (!entry) return "";
  const [x0, y0, x1, y1] = entry.shape.bounds;
  const w = Math.max(1, Math.ceil(x1 - x0));
  const h = Math.max(1, Math.ceil(y1 - y0));
  const fill = territoryFill(entry.entity);
  const defs: string[] = [
    '<clipPath id="corte"><path d="' + entry.shape.d + '"/></clipPath>',
  ];
  const body: string[] = [
    '<path d="' + entry.shape.d + '" fill="' + rgb(fill) + '"/>',
  ];

  if (view.mode !== "politica" && view.mode !== "regioes") {
    const step = (HATCH_STEP / Math.SQRT2).toFixed(2);
    const band = (HATCH_BAND / Math.SQRT2).toFixed(2);
    scene.biomes.forEach(({ entity, shape }, i) => {
      const color = BIOMES[entity.type].color;
      if (view.mode === "mista") {
        // A hachura vira um padrao de faixas giradas: o SVG repete sozinho.
        const id = "hachura" + i;
        defs.push(
          '<pattern id="' +
            id +
            '" width="' +
            step +
            '" height="' +
            step +
            '" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">' +
            '<rect width="' +
            band +
            '" height="' +
            step +
            '" fill="' +
            color +
            '" fill-opacity="' +
            BIOME_HATCH / 100 +
            '"/></pattern>',
        );
        body.push('<path d="' + shape.d + '" fill="url(#' + id + ')"/>');
      } else {
        body.push(
          '<path d="' +
            shape.d +
            '" fill="' +
            color +
            '" fill-opacity="' +
            BIOME_FLAT / 100 +
            '"/>',
        );
      }
    });
  }

  const border =
    view.showBorders && hasBorder(entry.entity)
      ? '<path d="' +
        entry.shape.d +
        '" fill="none" stroke="' +
        rgb(fill, 0.45) +
        '" stroke-width="1.2" stroke-linejoin="round"/>'
      : "";

  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' +
    x0.toFixed(2) +
    " " +
    y0.toFixed(2) +
    " " +
    w +
    " " +
    h +
    '" width="' +
    w +
    '" height="' +
    h +
    '">' +
    "<defs>" +
    defs.join("") +
    "</defs>" +
    '<g clip-path="url(#corte)">' +
    body.join("") +
    "</g>" +
    border +
    "</svg>"
  );
}
