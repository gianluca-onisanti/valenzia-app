import { PHASE_BIT, type BodySummary } from '@valenzia/shared'
import { api } from './api'
import { BIOMES } from './biomes'
import { decodeLayer, readDraft, type Draft } from './store'
import type { Texture } from './globe'
import { isWet, moistureGrid } from './globeGL'
import {
  createMapBase,
  hexToRgb,
  materialPalette,
  paintComposite,
  rectOf,
  syncPhases,
} from './layers'

/**
 * A pele dos vizinhos no globo (planeta-mae, luas, luas irmas).
 *
 * Regra: quem nao esta em foco aparece sempre na visao de **biomas** -- o
 * chao com as texturas dos materiais e os biomas por cima, sem paises. A
 * politica e coisa do corpo que se esta editando. Sai da mesma receita do
 * editor (paintComposite) e e reduzida para o tamanho de um vizinho no ceu.
 *
 * Se este navegador tem um rascunho do vizinho (edicao ainda nao salva), e
 * ele que aparece: quem pinta mar na lua ve o mar dela no ceu do planeta.
 * Sem rascunho, valem as camadas do servidor.
 */

/** Largura maxima da textura de um vizinho: ele nunca passa de ~420px na tela. */
const COMPANION_WIDTH = 1024

/**
 * A pele de um vizinho e, se ele tiver agua, a umidade para as nuvens dele
 * (ver moistureGrid): o ceu do planeta mostra as nuvens das luas, e o da lua
 * as do planeta.
 */
export interface CompanionTexture extends Texture {
  moisture: Uint8Array | null
}

const cache = new Map<string, Promise<CompanionTexture>>()

/** A textura do vizinho, montada uma vez por revisao (e por rascunho). */
export async function companionTexture(body: BodySummary): Promise<CompanionTexture> {
  const draft = await readDraft(body.id)
  const key = body.id + ':' + body.revision + ':' + (draft?.savedAt ?? 0)
  let pending = cache.get(key)
  if (!pending) {
    pending = build(body, draft)
      .catch(() => (draft ? build(body, null) : Promise.reject(new Error('sem camadas'))))
      .catch(() => fromThumbnail(body))
    cache.set(key, pending)
  }
  return pending
}

async function build(body: BodySummary, draft: Draft | null): Promise<CompanionTexture> {
  const doc = await api.getBody(body.id)
  const { width, height } = doc
  const [terrainBlob, biomeBlob] = draft
    ? [draft.terrain, draft.biome]
    : await Promise.all([api.getLayer(body.id, 'terrain'), api.getLayer(body.id, 'biome')])
  const [terrain, biome] = await Promise.all([
    decodeLayer(terrainBlob, width, height),
    decodeLayer(biomeBlob, width, height),
  ])
  // Do rascunho vem tambem o que define as cores: materiais e biomas.
  const materials = draft?.world.materials?.length ? draft.world.materials : doc.materials
  const areas = draft ? (draft.world.biomes ?? []) : doc.biomes

  const base = createMapBase(width, height)
  base.terrain.set(terrain)
  syncPhases(base, materials)
  const liquid = new Uint8Array(65536)
  for (let code = 0; code < 65536; code++) if (base.phaseBit[code] === PHASE_BIT.liquid) liquid[code] = 1
  const grid = moistureGrid(base.terrain, width, height, liquid)
  const moisture = isWet(grid) ? grid : null

  // Tinta de bioma sem ficha (orfa) nao pinta nada.
  const known = new Set(areas.map((b) => b.slot))
  for (let i = 0; i < biome.length; i++) if (biome[i] !== 0 && !known.has(biome[i])) biome[i] = 0
  const maxB = areas.reduce((m, b) => Math.max(m, b.slot), 0)
  const biomePalette = new Uint8Array((maxB + 1) * 3 + 3)
  for (const b of areas) {
    const [r, g, bl] = hexToRgb(BIOMES[b.type].color)
    biomePalette[b.slot * 3] = r
    biomePalette[b.slot * 3 + 1] = g
    biomePalette[b.slot * 3 + 2] = bl
  }

  const full = document.createElement('canvas')
  full.width = width
  full.height = height
  const fullCtx = full.getContext('2d')
  if (!fullCtx) throw new Error('Canvas 2D indisponível')
  paintComposite(
    fullCtx,
    base,
    new Uint16Array(width * height),
    biome,
    { ...materialPalette(materials), territory: new Uint8Array(3), biome: biomePalette },
    { mode: 'biomas', showBorders: false, coastLine: false },
    rectOf(0, 0, width - 1, height - 1),
  )

  const w = Math.min(COMPANION_WIDTH, width)
  const h = Math.max(1, Math.round((height * w) / width))
  const small = document.createElement('canvas')
  small.width = w
  small.height = h
  const ctx = small.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas 2D indisponível')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(full, 0, 0, w, h)
  return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h, moisture }
}

/** Plano B: a miniatura do atlas (ou um cinza), se as camadas falharem. */
function fromThumbnail(body: BodySummary): Promise<CompanionTexture> {
  const flat = (): CompanionTexture => ({
    data: new Uint8ClampedArray([140, 140, 136, 255, 140, 140, 136, 255]),
    width: 2,
    height: 1,
    moisture: null,
  })
  if (!body.hasThumbnail) return Promise.resolve(flat())
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) return resolve(flat())
      ctx.drawImage(img, 0, 0)
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
      resolve({ data: image.data, width: canvas.width, height: canvas.height, moisture: null })
    }
    img.onerror = () => resolve(flat())
    img.src = api.thumbnailUrl(body.id, body.revision)
  })
}
