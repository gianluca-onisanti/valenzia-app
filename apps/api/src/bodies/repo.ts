import { randomUUID } from 'node:crypto'
import { and, count, eq, sql } from 'drizzle-orm'
import {
  slug,
  compareMoons,
  type BiomeArea,
  type BodyDocument,
  type BodyMeta,
  type BodyOrigin,
  type BodySummary,
  type BodyTreeNode,
  type LayerKind,
  type Region,
  type RegionLevel,
  type Road,
  REGION_LEVELS,
  type Material,
  type PatchBodyInput,
  type ReprojectInput,
  type SourceProjection,
  ICE,
  equirectHeight,
  mercatorRowMap,
  mercatorY,
  remapRows,
  toElevationValue,
  type ReliefSettings,
  type RingSpec,
  type Poi,
  type SaveDocumentInput,
  type Territory,
  parsePopulation,
} from '@valenzia/shared'
import type { Database } from '../db/client'
import { biomeAreas, bodies, layers, materials, pois, regions, roads, territories } from '../db/schema'
import { badRequest, conflict, notFound } from '../errors'
import { decodeLayerPng, encodeLayerPng, pngInfo } from '../terrain/codec'
import { renderThumbnail } from '../terrain/thumbnail'

type BodyRow = typeof bodies.$inferSelect
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
type Executor = Database | Tx

/* ------------------------------------------------------------ mapeamento */

function toMeta(row: BodyRow): BodyMeta {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    radiusKm: row.radiusKm,
    width: row.width,
    height: row.height,
    origin: row.origin,
    parentId: row.parentId,
    rings: row.rings ?? null,
    axialTilt: row.axialTilt,
    retrograde: row.retrograde,
    rotationHours: row.rotationHours ?? null,
    orbitKm: row.orbitKm ?? null,
    sourceProjection: row.sourceProjection,
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** Opcional no JSON em vez de `null`: o editor trata ausencia como vazio. */
function opt<T>(value: T | null): T | undefined {
  return value === null ? undefined : value
}

/* --------------------------------------------------------------- leitura */

/** O atlas: planetas com as luas penduradas, sem nenhum byte de camada. */
export async function listTree(db: Database): Promise<BodyTreeNode[]> {
  const rows = await db
    .select({
      id: bodies.id,
      ownerId: bodies.ownerId,
      parentId: bodies.parentId,
      name: bodies.name,
      slug: bodies.slug,
      description: bodies.description,
      radiusKm: bodies.radiusKm,
      width: bodies.width,
      height: bodies.height,
      origin: bodies.origin,
      rings: bodies.rings,
      axialTilt: bodies.axialTilt,
      retrograde: bodies.retrograde,
      rotationHours: bodies.rotationHours,
      orbitKm: bodies.orbitKm,
      sourceProjection: bodies.sourceProjection,
      revision: bodies.revision,
      createdAt: bodies.createdAt,
      updatedAt: bodies.updatedAt,
      hasThumbnail: sql<boolean>`${bodies.thumbnail} is not null`,
    })
    .from(bodies)
    .orderBy(bodies.name)

  const territoryCounts = await db
    .select({ bodyId: territories.bodyId, n: count() })
    .from(territories)
    .groupBy(territories.bodyId)
  const poiCounts = await db
    .select({ bodyId: pois.bodyId, n: count() })
    .from(pois)
    .groupBy(pois.bodyId)
  const tCount = new Map(territoryCounts.map((r) => [r.bodyId, r.n]))
  const pCount = new Map(poiCounts.map((r) => [r.bodyId, r.n]))

  const summaries: BodySummary[] = rows.map((row) => ({
    ...toMeta({ ...row, thumbnail: null, relief: null }),
    territoryCount: tCount.get(row.id) ?? 0,
    poiCount: pCount.get(row.id) ?? 0,
    hasThumbnail: row.hasThumbnail,
  }))

  const planets: BodyTreeNode[] = summaries
    .filter((b) => !b.parentId)
    .map((b) => ({ ...b, moons: [] }))
  const byId = new Map(planets.map((p) => [p.id, p]))
  for (const body of summaries) {
    if (!body.parentId) continue
    const parent = byId.get(body.parentId)
    // Pai inexistente nao deveria acontecer (set null na FK), mas se
    // acontecer, a lua aparece solta em vez de sumir do atlas.
    if (parent) parent.moons.push(body)
    else planets.push({ ...body, moons: [] })
  }
  // Cada planeta lista as luas da mais perto para a mais longe.
  for (const planet of planets) planet.moons.sort(compareMoons)
  return planets
}

async function requireBody(db: Executor, id: string): Promise<BodyRow> {
  const [row] = await db.select().from(bodies).where(eq(bodies.id, id))
  if (!row) throw notFound('Corpo')
  return row
}

export async function getDocument(db: Database, id: string): Promise<BodyDocument> {
  const row = await requireBody(db, id)
  const [mats, terrs, biomes, points, regionRows, roadRows] = await Promise.all([
    db.select().from(materials).where(eq(materials.bodyId, id)).orderBy(materials.sort, materials.code),
    db.select().from(territories).where(eq(territories.bodyId, id)).orderBy(territories.slot),
    db.select().from(biomeAreas).where(eq(biomeAreas.bodyId, id)).orderBy(biomeAreas.slot),
    db.select().from(pois).where(eq(pois.bodyId, id)).orderBy(pois.name),
    db.select().from(regions).where(eq(regions.bodyId, id)).orderBy(regions.level, regions.slot),
    db.select().from(roads).where(eq(roads.bodyId, id)).orderBy(roads.name),
  ])
  return {
    ...toMeta(row),
    materials: mats.map(
      (m): Material => ({
        code: m.code,
        name: m.name,
        phase: m.phase,
        color: m.color,
        texture: m.texture ?? null,
      }),
    ),
    territories: terrs.map(
      (t): Territory => ({
        id: t.id,
        slot: t.slot,
        name: t.name,
        kind: t.kind,
        color: t.color,
        governo: opt(t.governo),
        populacao: parsePopulation(t.populacao),
        descricao: opt(t.descricao),
        labelPos: t.labelX !== null && t.labelY !== null ? [t.labelX, t.labelY] : undefined,
        hydro: (t.hydro ?? undefined) as Territory['hydro'],
        autoHydro: t.autoHydro ?? undefined,
        autoName: t.autoName ?? undefined,
      }),
    ),
    biomes: biomes.map(
      (b): BiomeArea => ({
        id: b.id,
        slot: b.slot,
        name: b.name,
        type: b.type as BiomeArea['type'],
        descricao: opt(b.descricao),
        auto: b.auto ?? undefined,
      }),
    ),
    relief: row.relief ?? null,
    regions: regionRows.map(
      (r): Region => ({
        id: r.id,
        slot: r.slot,
        level: r.level as RegionLevel,
        name: r.name,
        color: r.color,
        descricao: opt(r.descricao),
        labelPos: r.labelX !== null && r.labelY !== null ? [r.labelX, r.labelY] : undefined,
      }),
    ),
    roads: roadRows.map(
      (r): Road => ({
        id: r.id,
        name: r.name,
        points: r.points,
        descricao: opt(r.descricao),
      }),
    ),
    pois: points.map(
      (p): Poi => ({
        id: p.id,
        name: p.name,
        type: p.type as Poi['type'],
        x: p.x,
        y: p.y,
        descricao: opt(p.descricao),
      }),
    ),
  }
}

/** A camada, ou null se ela nao existe (as opcionais: relevo, altitude). */
export async function findLayer(db: Database, id: string, kind: LayerKind): Promise<Buffer | null> {
  const [row] = await db
    .select({ png: layers.png })
    .from(layers)
    .where(and(eq(layers.bodyId, id), eq(layers.kind, kind)))
  return row?.png ?? null
}

export async function getLayer(db: Database, id: string, kind: LayerKind): Promise<Buffer> {
  const [row] = await db
    .select({ png: layers.png })
    .from(layers)
    .where(and(eq(layers.bodyId, id), eq(layers.kind, kind)))
  if (!row) throw notFound('Camada')
  return row.png
}

export async function getThumbnail(db: Database, id: string): Promise<Buffer> {
  const [row] = await db
    .select({ thumbnail: bodies.thumbnail })
    .from(bodies)
    .where(eq(bodies.id, id))
  if (!row?.thumbnail) throw notFound('Miniatura')
  return row.thumbnail
}

/* ------------------------------------------------------------ vinculos */

/**
 * As regras de lua: o pai tem de existir e ser planeta, ninguem orbita a si
 * mesmo, e um planeta que ja tem luas nao vira lua (seriam luas de lua).
 */
async function checkParent(db: Executor, bodyId: string | null, parentId: string): Promise<void> {
  if (bodyId === parentId) throw badRequest('Um corpo não pode orbitar a si mesmo')
  const [parent] = await db
    .select({ id: bodies.id, parentId: bodies.parentId })
    .from(bodies)
    .where(eq(bodies.id, parentId))
  if (!parent) throw badRequest('O corpo escolhido para orbitar não existe')
  if (parent.parentId) {
    throw conflict('Esse corpo já é uma lua: luas não podem ter luas')
  }
  if (bodyId) {
    const [moons] = await db
      .select({ n: count() })
      .from(bodies)
      .where(eq(bodies.parentId, bodyId))
    if ((moons?.n ?? 0) > 0) {
      throw conflict(
        'Este planeta tem luas. Desvincule as luas dele antes de fazê-lo orbitar outro planeta',
      )
    }
  }
}

/* ------------------------------------------------------------- escrita */

export interface NewBody {
  name: string
  description?: string
  radiusKm: number
  parentId?: string | null
  width: number
  height: number
  origin: BodyOrigin
  rings?: RingSpec | null
  axialTilt?: number
  retrograde?: boolean
  rotationHours?: number | null
  orbitKm?: number | null
  sourceProjection?: SourceProjection
  materials: Material[]
  terrainPng: Buffer
  territoryPng?: Buffer
  biomePng?: Buffer
  /** As camadas do relevo, se o corpo ja as tiver (a copia de uma reprojecao). */
  reliefPng?: Buffer
  elevationPng?: Buffer
  relief?: ReliefSettings | null
  territories?: Territory[]
  biomes?: BiomeArea[]
  pois?: Poi[]
  regions?: Region[]
  roads?: Road[]
  /** As camadas das regioes, por nivel (so as que existem). */
  regionPngs?: Partial<Record<RegionLevel, Buffer>>
}

async function checkLayerSize(png: Buffer, width: number, height: number, label: string) {
  const info = await pngInfo(png)
  if (info.width !== width || info.height !== height) {
    throw badRequest(
      'A camada ' + label + ' tem ' + info.width + 'x' + info.height +
        ', mas o mapa tem ' + width + 'x' + height,
    )
  }
}

async function upsertLayer(db: Executor, bodyId: string, kind: LayerKind, png: Buffer) {
  await db
    .insert(layers)
    .values({ bodyId, kind, png })
    .onConflictDoUpdate({
      target: [layers.bodyId, layers.kind],
      set: { png, updatedAt: new Date() },
    })
}

/**
 * Troca o conteudo inteiro de um corpo: materiais, fichas e pontos. Regioes e
 * estradas ausentes (editor antigo) ficam como estavam.
 */
async function replaceContent(
  tx: Executor,
  bodyId: string,
  content: {
    materials: Material[]
    territories: Territory[]
    biomes: BiomeArea[]
    pois: Poi[]
    regions?: Region[]
    roads?: Road[]
  },
) {
  if (content.regions) {
    await tx.delete(regions).where(eq(regions.bodyId, bodyId))
    if (content.regions.length) {
      await tx.insert(regions).values(
        content.regions.map((r) => ({
          id: r.id,
          bodyId,
          level: r.level,
          slot: r.slot,
          slug: slug(r.name),
          name: r.name,
          color: r.color,
          descricao: r.descricao ?? null,
          labelX: r.labelPos?.[0] ?? null,
          labelY: r.labelPos?.[1] ?? null,
        })),
      )
    }
  }
  if (content.roads) {
    await tx.delete(roads).where(eq(roads.bodyId, bodyId))
    for (let i = 0; i < content.roads.length; i += 2000) {
      await tx.insert(roads).values(
        content.roads.slice(i, i + 2000).map((r) => ({
          id: r.id,
          bodyId,
          slug: slug(r.name),
          name: r.name,
          points: r.points,
          descricao: r.descricao ?? null,
        })),
      )
    }
  }
  await tx.delete(materials).where(eq(materials.bodyId, bodyId))
  await tx.delete(territories).where(eq(territories.bodyId, bodyId))
  await tx.delete(biomeAreas).where(eq(biomeAreas.bodyId, bodyId))
  await tx.delete(pois).where(eq(pois.bodyId, bodyId))

  if (content.materials.length) {
    await tx.insert(materials).values(
      content.materials.map((m, i) => ({
        bodyId,
        code: m.code,
        name: m.name,
        phase: m.phase,
        color: m.color,
        texture: m.texture ?? null,
        sort: i,
      })),
    )
  }
  if (content.territories.length) {
    await tx.insert(territories).values(
      content.territories.map((t) => ({
        id: t.id,
        bodyId,
        slot: t.slot,
        slug: slug(t.name),
        name: t.name,
        kind: t.kind,
        color: t.color,
        governo: t.governo ?? null,
        populacao: t.populacao === undefined ? null : String(t.populacao),
        descricao: t.descricao ?? null,
        labelX: t.labelPos?.[0] ?? null,
        labelY: t.labelPos?.[1] ?? null,
        hydro: t.hydro ?? null,
        autoHydro: t.autoHydro ?? null,
        autoName: t.autoName ?? null,
      })),
    )
  }
  if (content.biomes.length) {
    await tx.insert(biomeAreas).values(
      content.biomes.map((b) => ({
        id: b.id,
        bodyId,
        slot: b.slot,
        slug: slug(b.name),
        name: b.name,
        type: b.type,
        descricao: b.descricao ?? null,
        auto: b.auto ?? null,
      })),
    )
  }
  if (content.pois.length) {
    // Em lotes: um mundo cheio de pontos passaria do limite de parametros.
    for (let i = 0; i < content.pois.length; i += 2000) {
      await tx.insert(pois).values(
        content.pois.slice(i, i + 2000).map((p) => ({
          id: p.id,
          bodyId,
          slug: slug(p.name),
          name: p.name,
          type: p.type,
          x: p.x,
          y: p.y,
          descricao: p.descricao ?? null,
        })),
      )
    }
  }
}

export async function createBody(db: Database, input: NewBody): Promise<BodyDocument> {
  await checkLayerSize(input.terrainPng, input.width, input.height, 'de terreno')
  if (input.territoryPng) {
    await checkLayerSize(input.territoryPng, input.width, input.height, 'de território')
  }
  if (input.biomePng) await checkLayerSize(input.biomePng, input.width, input.height, 'de bioma')

  // Todo corpo nasce com as tres camadas (as que faltam, vazias) e com uma
  // miniatura, para o atlas ja mostrar previa.
  const empty = () => encodeLayerPng(new Uint16Array(input.width * input.height), input.width, input.height)
  const territoryPng = input.territoryPng ?? (await empty())
  const biomePng = input.biomePng ?? (await empty())
  const terrain = (await decodeLayerPng(input.terrainPng)).layer
  const territoryLayer = input.territories?.length
    ? (await decodeLayerPng(territoryPng)).layer
    : undefined
  const biomeLayer = input.biomes?.length ? (await decodeLayerPng(biomePng)).layer : undefined
  const thumbnail = await renderThumbnail(terrain, input.width, input.height, input.materials, {
    territory: territoryLayer ? { layer: territoryLayer, entities: input.territories ?? [] } : undefined,
    biome: biomeLayer ? { layer: biomeLayer, areas: input.biomes ?? [] } : undefined,
  })

  const id = await db.transaction(async (tx) => {
    if (input.parentId) await checkParent(tx, null, input.parentId)
    const [row] = await tx
      .insert(bodies)
      .values({
        name: input.name,
        slug: slug(input.name),
        description: input.description ?? '',
        radiusKm: input.radiusKm,
        parentId: input.parentId ?? null,
        width: input.width,
        height: input.height,
        origin: input.origin,
        rings: input.rings ?? null,
        axialTilt: input.axialTilt ?? 0,
        retrograde: input.retrograde ?? false,
        rotationHours: input.rotationHours ?? null,
        orbitKm: input.orbitKm ?? null,
        sourceProjection: input.sourceProjection ?? 'equirect',
        relief: input.relief ?? null,
        thumbnail,
      })
      .returning({ id: bodies.id })
    await replaceContent(tx, row.id, {
      materials: input.materials,
      territories: input.territories ?? [],
      biomes: input.biomes ?? [],
      pois: input.pois ?? [],
      regions: input.regions ?? [],
      roads: input.roads ?? [],
    })
    for (const level of REGION_LEVELS) {
      const png = input.regionPngs?.[level]
      if (png) await upsertLayer(tx, row.id, level, png)
    }
    await upsertLayer(tx, row.id, 'terrain', input.terrainPng)
    await upsertLayer(tx, row.id, 'territory', territoryPng)
    await upsertLayer(tx, row.id, 'biome', biomePng)
    if (input.reliefPng) await upsertLayer(tx, row.id, 'relief', input.reliefPng)
    if (input.elevationPng) await upsertLayer(tx, row.id, 'elevation', input.elevationPng)
    return row.id
  })
  return getDocument(db, id)
}

export async function patchBody(
  db: Database,
  id: string,
  patch: PatchBodyInput,
): Promise<BodyDocument> {
  await db.transaction(async (tx) => {
    await requireBody(tx, id)
    if (patch.parentId) await checkParent(tx, id, patch.parentId)
    const set: Partial<typeof bodies.$inferInsert> = { updatedAt: new Date() }
    if (patch.name !== undefined) {
      set.name = patch.name
      set.slug = slug(patch.name)
    }
    if (patch.description !== undefined) set.description = patch.description
    if (patch.radiusKm !== undefined) set.radiusKm = patch.radiusKm
    if (patch.parentId !== undefined) set.parentId = patch.parentId
    if (patch.rings !== undefined) set.rings = patch.rings
    if (patch.axialTilt !== undefined) set.axialTilt = patch.axialTilt
    if (patch.retrograde !== undefined) set.retrograde = patch.retrograde
    if (patch.rotationHours !== undefined) set.rotationHours = patch.rotationHours
    if (patch.orbitKm !== undefined) set.orbitKm = patch.orbitKm
    await tx.update(bodies).set(set).where(eq(bodies.id, id))
  })
  return getDocument(db, id)
}

export async function deleteBody(db: Database, id: string): Promise<void> {
  const deleted = await db.delete(bodies).where(eq(bodies.id, id)).returning({ id: bodies.id })
  if (deleted.length === 0) throw notFound('Corpo')
}

export interface SaveFiles {
  terrain: Buffer
  territory: Buffer
  biome: Buffer
  /** Opcionais: so vem de quem ja usou o modo Relevo. */
  relief?: Buffer
  elevation?: Buffer
  /** As camadas das regioes: so vem de quem ja pintou aquele nivel. */
  continente?: Buffer
  regiao?: Buffer
  subregiao?: Buffer
  thumbnail?: Buffer
}

/**
 * O Salvar do editor. Tudo numa transacao so: ou o mundo inteiro e as tres
 * camadas mudam juntos, ou nada muda. A revisao lida pelo editor tem de
 * bater com a do banco -- senao alguem salvou no meio, e sobrescrever
 * jogaria o trabalho dessa pessoa fora.
 */
export async function saveDocument(
  db: Database,
  id: string,
  input: SaveDocumentInput,
  files: SaveFiles,
): Promise<BodyDocument> {
  const body = await requireBody(db, id)
  await checkLayerSize(files.terrain, body.width, body.height, 'de terreno')
  await checkLayerSize(files.territory, body.width, body.height, 'de território')
  await checkLayerSize(files.biome, body.width, body.height, 'de bioma')
  if (files.relief) await checkLayerSize(files.relief, body.width, body.height, 'de relevo')
  if (files.elevation) await checkLayerSize(files.elevation, body.width, body.height, 'de altitude')
  for (const level of REGION_LEVELS) {
    const png = files[level]
    if (png) await checkLayerSize(png, body.width, body.height, 'de ' + level)
  }
  if (files.thumbnail) await pngInfo(files.thumbnail)

  await db.transaction(async (tx) => {
    const updated = await tx
      .update(bodies)
      .set({
        name: input.name,
        slug: slug(input.name),
        revision: sql`${bodies.revision} + 1`,
        updatedAt: new Date(),
        // Sem o campo (editor antigo), os botoes do relevo ficam como estavam.
        ...(input.relief !== undefined ? { relief: input.relief } : {}),
        ...(files.thumbnail ? { thumbnail: files.thumbnail } : {}),
      })
      .where(and(eq(bodies.id, id), eq(bodies.revision, input.expectedRevision)))
      .returning({ id: bodies.id })
    if (updated.length === 0) {
      throw conflict(
        'Este mapa foi salvo em outro lugar depois que você o abriu. ' +
          'Recarregue para ver a versão nova (o seu rascunho fica guardado).',
      )
    }
    await replaceContent(tx, id, input as Parameters<typeof replaceContent>[2])
    await upsertLayer(tx, id, 'terrain', files.terrain)
    await upsertLayer(tx, id, 'territory', files.territory)
    await upsertLayer(tx, id, 'biome', files.biome)
    if (files.relief) await upsertLayer(tx, id, 'relief', files.relief)
    if (files.elevation) await upsertLayer(tx, id, 'elevation', files.elevation)
    for (const level of REGION_LEVELS) {
      const png = files[level]
      if (png) await upsertLayer(tx, id, level, png)
    }
  })
  return getDocument(db, id)
}

/** Uma camada opcional (relevo, altitude) ja decodificada, ou null se o corpo nao a tem. */
async function optionalLayer(db: Database, id: string, kind: LayerKind): Promise<Uint16Array | null> {
  const [row] = await db
    .select({ png: layers.png })
    .from(layers)
    .where(and(eq(layers.bodyId, id), eq(layers.kind, kind)))
  return row ? (await decodeLayerPng(row.png)).layer : null
}

/* ------------------------------------------------------------ reprojecao */

/**
 * Converte um corpo desenhado em Mercator para o equirretangular do app (ver
 * projection.ts no shared). A largura fica; a altura vira W/2. As linhas da
 * origem mudam de lugar, e o que passa da latitude que a imagem cobre vira
 * calota polar: no terreno, o material escolhido; em paises e biomas, nada.
 * Pontos e posicoes de nome descem junto.
 *
 * 'replace' troca este corpo, com a mesma checagem de revisao do Salvar.
 * 'copy' cria um corpo novo (ids novos, sem as luas) e deixa o original.
 */
export async function reprojectBody(
  db: Database,
  id: string,
  input: ReprojectInput,
): Promise<BodyDocument> {
  const doc = await getDocument(db, id)
  if (doc.sourceProjection === 'mercator') {
    throw conflict('Este corpo já foi convertido de Mercator. Converter de novo o espremeria outra vez')
  }
  if (doc.revision !== input.expectedRevision) {
    throw conflict('Este mapa mudou depois que você o abriu. Recarregue e tente de novo')
  }

  let materialsOut = doc.materials
  let capCode: number
  if ('code' in input.cap) {
    capCode = input.cap.code
    if (!doc.materials.some((m) => m.code === capCode)) {
      throw badRequest('O material escolhido para as calotas não existe neste corpo')
    }
  } else {
    const wanted = input.cap.material
    const key = wanted.name.trim().toLowerCase()
    // Ja existe um material com esse nome (o Gelo, quase sempre): usa ele.
    const existing = doc.materials.find((m) => m.name.trim().toLowerCase() === key)
    if (existing) {
      capCode = existing.code
    } else {
      capCode = doc.materials.reduce((max, m) => Math.max(max, m.code), -1) + 1
      materialsOut = [
        ...doc.materials,
        { code: capCode, texture: key === 'gelo' ? ICE.texture : null, ...wanted },
      ]
    }
  }

  const W = doc.width
  const srcH = doc.height
  const dstH = equirectHeight(W)
  const rowMap = mercatorRowMap(W, srcH, dstH)
  const [terrainSrc, territorySrc, biomeSrc] = await Promise.all(
    (['terrain', 'territory', 'biome'] as const).map(async (kind) =>
      (await decodeLayerPng(await getLayer(db, id, kind))).layer,
    ),
  )
  const terrain = remapRows(terrainSrc, W, rowMap, [capCode])
  const territory = remapRows(territorySrc, W, rowMap, [0])
  const biome = remapRows(biomeSrc, W, rowMap, [0])
  // O relevo desce junto; a calota nova fica sem marca e ao nivel do mar
  // (gerar de novo preenche).
  const [reliefSrc, elevationSrc] = await Promise.all([
    optionalLayer(db, id, 'relief'),
    optionalLayer(db, id, 'elevation'),
  ])
  const reliefPng = reliefSrc
    ? await encodeLayerPng(remapRows(reliefSrc, W, rowMap, [0]), W, dstH)
    : undefined
  const elevationPng = elevationSrc
    ? await encodeLayerPng(remapRows(elevationSrc, W, rowMap, [toElevationValue(0)]), W, dstH)
    : undefined
  const moveY = (y: number) => Math.min(dstH - 0.5, Math.max(0.5, mercatorY(y, W, srcH, dstH)))
  const regionPngs: Partial<Record<RegionLevel, Buffer>> = {}
  for (const level of REGION_LEVELS) {
    const src = await optionalLayer(db, id, level)
    if (src) regionPngs[level] = await encodeLayerPng(remapRows(src, W, rowMap, [0]), W, dstH)
  }
  const regionsOut = doc.regions.map((r) => ({
    ...r,
    labelPos: r.labelPos ? ([r.labelPos[0], moveY(r.labelPos[1])] as [number, number]) : undefined,
  }))
  const roadsOut = doc.roads.map((r) => ({
    ...r,
    points: r.points.map(([x, y]) => [x, moveY(y)] as [number, number]),
  }))

  const pointsOut = doc.pois.map((p) => ({ ...p, y: moveY(p.y) }))
  const territoriesOut = doc.territories.map((t) => ({
    ...t,
    labelPos: t.labelPos ? ([t.labelPos[0], moveY(t.labelPos[1])] as [number, number]) : undefined,
  }))
  const [terrainPng, territoryPng, biomePng] = await Promise.all([
    encodeLayerPng(terrain, W, dstH),
    encodeLayerPng(territory, W, dstH),
    encodeLayerPng(biome, W, dstH),
  ])

  if (input.mode === 'copy') {
    return createBody(db, {
      name: input.name ?? doc.name + ' (Mercator)',
      description: doc.description,
      radiusKm: doc.radiusKm,
      parentId: doc.parentId,
      width: W,
      height: dstH,
      origin: doc.origin,
      rings: doc.rings,
      axialTilt: doc.axialTilt,
      retrograde: doc.retrograde,
      rotationHours: doc.rotationHours,
      orbitKm: doc.orbitKm,
      sourceProjection: 'mercator',
      materials: materialsOut,
      terrainPng,
      territoryPng,
      biomePng,
      reliefPng,
      elevationPng,
      relief: doc.relief,
      territories: territoriesOut.map((t) => ({ ...t, id: randomUUID() })),
      biomes: doc.biomes.map((b) => ({ ...b, id: randomUUID() })),
      pois: pointsOut.map((p) => ({ ...p, id: randomUUID() })),
      regions: regionsOut.map((r) => ({ ...r, id: randomUUID() })),
      roads: roadsOut.map((r) => ({ ...r, id: randomUUID() })),
      regionPngs,
    })
  }

  const thumbnail = await renderThumbnail(terrain, W, dstH, materialsOut, {
    territory: { layer: territory, entities: doc.territories },
    biome: { layer: biome, areas: doc.biomes },
  })
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(bodies)
      .set({
        height: dstH,
        sourceProjection: 'mercator',
        thumbnail,
        revision: sql`${bodies.revision} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(bodies.id, id), eq(bodies.revision, input.expectedRevision)))
      .returning({ id: bodies.id })
    if (updated.length === 0) {
      throw conflict('Este mapa mudou depois que você o abriu. Recarregue e tente de novo')
    }
    await replaceContent(tx, id, {
      materials: materialsOut,
      territories: territoriesOut,
      biomes: doc.biomes,
      pois: pointsOut,
      regions: regionsOut,
      roads: roadsOut,
    })
    for (const level of REGION_LEVELS) {
      const png = regionPngs[level]
      if (png) await upsertLayer(tx, id, level, png)
    }
    await upsertLayer(tx, id, 'terrain', terrainPng)
    await upsertLayer(tx, id, 'territory', territoryPng)
    await upsertLayer(tx, id, 'biome', biomePng)
    if (reliefPng) await upsertLayer(tx, id, 'relief', reliefPng)
    if (elevationPng) await upsertLayer(tx, id, 'elevation', elevationPng)
  })
  return getDocument(db, id)
}

/**
 * Refaz a miniatura de um corpo a partir do que esta gravado (visao de
 * biomas, com fronteiras). Nao mexe na revisao: so a imagem do atlas muda.
 */
export async function refreshThumbnail(db: Database, id: string): Promise<void> {
  const doc = await getDocument(db, id)
  const [terrain, territory, biome] = await Promise.all(
    (['terrain', 'territory', 'biome'] as const).map(async (kind) =>
      (await decodeLayerPng(await getLayer(db, id, kind))).layer,
    ),
  )
  const thumbnail = await renderThumbnail(terrain, doc.width, doc.height, doc.materials, {
    territory: { layer: territory, entities: doc.territories },
    biome: { layer: biome, areas: doc.biomes },
  })
  await db.update(bodies).set({ thumbnail }).where(eq(bodies.id, id))
}

