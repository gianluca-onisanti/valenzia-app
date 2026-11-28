import sharp from 'sharp'
import {
  BIOMES,
  applyTexture,
  compileTexture,
  type BiomeArea,
  type Material,
  type Territory,
} from '@valenzia/shared'

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Mesma mistura do editor na visao de biomas: 88% da cor do bioma. */
const BIOME_MIX = 0.88
/** Mesmo traco de fronteira do editor: a cor do pais escurecida. */
const BORDER_SHADE = 0.45

export interface ThumbnailLayers {
  territory?: { layer: Uint16Array; entities: Territory[] }
  biome?: { layer: Uint16Array; areas: BiomeArea[] }
}

/**
 * Miniatura de um corpo para o atlas, desenhada no servidor quando o corpo
 * nasce ou e convertido (o Salvar do editor depois manda a dele, com a mesma
 * receita).
 *
 * E a cara de planeta: o chao com as texturas dos materiais, os biomas por
 * cima e as fronteiras dos paises como linha -- sem pintar os paises, sem
 * nomes. Amostra o mapa direto no tamanho final.
 */
export async function renderThumbnail(
  terrain: Uint16Array,
  width: number,
  height: number,
  materials: Material[],
  layers: ThumbnailLayers = {},
  thumbWidth = 512,
): Promise<Buffer> {
  const tw = Math.min(thumbWidth, width)
  const th = Math.max(1, Math.round((height * tw) / width))
  const ground = new Map(
    materials.map((m) => [m.code, { color: rgb(m.color), texture: compileTexture(m.texture, rgb) }]),
  )
  const biomeColor = new Map(
    (layers.biome?.areas ?? []).map((b) => [b.slot, rgb(BIOMES[b.type]?.color ?? '#808080')]),
  )
  const border = new Map(
    (layers.territory?.entities ?? []).map((t) => {
      const [r, g, b] = rgb(t.color)
      return [t.slot, [r * BORDER_SHADE, g * BORDER_SHADE, b * BORDER_SHADE] as const]
    }),
  )
  const raw = Buffer.alloc(tw * th * 3)
  const out: [number, number, number] = [0, 0, 0]

  // Posicao no mapa de cada coluna e linha da miniatura.
  const mxs = Int32Array.from({ length: tw }, (_, x) => Math.min(width - 1, Math.floor(((x + 0.5) * width) / tw)))
  const mys = Int32Array.from({ length: th }, (_, y) => Math.min(height - 1, Math.floor(((y + 0.5) * height) / th)))
  const slotAt = (x: number, y: number) => {
    const layer = layers.territory?.layer
    if (!layer || x < 0 || y < 0 || x >= tw || y >= th) return 0
    const s = layer[mys[y] * width + mxs[x]]
    return border.has(s) ? s : 0
  }

  for (let y = 0; y < th; y++) {
    const my = mys[y]
    for (let x = 0; x < tw; x++) {
      const mx = mxs[x]
      const i = my * width + mx
      const g = ground.get(terrain[i])
      let r = 128
      let gr = 128
      let b = 128
      if (g) {
        ;[r, gr, b] = g.color
        if (g.texture) {
          applyTexture(g.texture, mx, my, r, gr, b, out)
          ;[r, gr, b] = out
        }
      }
      const bio = layers.biome ? biomeColor.get(layers.biome.layer[i]) : undefined
      if (bio) {
        r = r * (1 - BIOME_MIX) + bio[0] * BIOME_MIX
        gr = gr * (1 - BIOME_MIX) + bio[1] * BIOME_MIX
        b = b * (1 - BIOME_MIX) + bio[2] * BIOME_MIX
      }
      // Fronteira: o pais muda para o vizinho da direita ou de baixo (na
      // grade da miniatura, para a linha sair com 1 px).
      const here = slotAt(x, y)
      const right = slotAt(x + 1, y)
      const below = slotAt(x, y + 1)
      if (here !== right || here !== below) {
        const owner = here || right || below
        const line = border.get(owner)
        if (line) {
          r = line[0]
          gr = line[1]
          b = line[2]
        }
      }
      const o = (y * tw + x) * 3
      raw[o] = Math.min(255, Math.max(0, r))
      raw[o + 1] = Math.min(255, Math.max(0, gr))
      raw[o + 2] = Math.min(255, Math.max(0, b))
    }
  }
  return sharp(raw, { raw: { width: tw, height: th, channels: 3 } })
    .png({ compressionLevel: 9 })
    .toBuffer()
}
