/**
 * PNG das camadas, sem canvas.
 *
 * O valor de cada pixel de uma camada e um numero (slot de pais, codigo de
 * material), gravado como R + G*256. Passar isso pelo canvas do navegador nao
 * e confiavel: ele trata a imagem como cor e pode ajustar um bit aqui e ali
 * (ao gravar, apareciam pixels com G+1 espalhados -- o slot 0 virava 256, o 1
 * virava 257). Cada Salvar reintroduzia a sujeira, e cada abertura do mapa
 * "limpava pixels soltos" de novo.
 *
 * Aqui o PNG e montado e lido a mao, com a compressao nativa do navegador
 * (CompressionStream/DecompressionStream, formato zlib, que e o do PNG).
 * Valores exatos nos dois sentidos.
 */

const SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

let crcTable: Uint32Array | null = null
function crc32(bytes: Uint8Array, start = 0, end = bytes.length, seed = 0xffffffff): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let c = seed
  for (let i = start; i < end; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return c >>> 0
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, (crc32(out, 4, 8 + data.length) ^ 0xffffffff) >>> 0)
  return out
}

async function pump(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const piped = new Blob([data as BlobPart]).stream().pipeThrough(stream)
  return new Uint8Array(await new Response(piped).arrayBuffer())
}

/** Camada -> PNG RGB de 8 bits, com o valor em R + G*256. */
export async function encodeLayerPng(layer: Uint16Array, width: number, height: number): Promise<Blob> {
  const stride = width * 3 + 1
  const raw = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    // Filtro "Sub" (1): areas chapadas viram zeros e comprimem muito bem.
    const row = y * stride
    raw[row] = 1
    let prevR = 0
    let prevG = 0
    for (let x = 0; x < width; x++) {
      const v = layer[y * width + x]
      const r = v & 0xff
      const g = (v >> 8) & 0xff
      const o = row + 1 + x * 3
      raw[o] = (r - prevR) & 0xff
      raw[o + 1] = (g - prevG) & 0xff
      // B sempre 0: a diferenca para o vizinho tambem.
      prevR = r
      prevG = g
    }
  }
  const header = new Uint8Array(13)
  const hv = new DataView(header.buffer)
  hv.setUint32(0, width)
  hv.setUint32(4, height)
  header[8] = 8 // bits por canal
  header[9] = 2 // RGB
  const idat = await pump(raw, new CompressionStream('deflate'))
  return new Blob(
    [SIGNATURE, chunk('IHDR', header), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))] as BlobPart[],
    { type: 'image/png' },
  )
}

export class UnsupportedPng extends Error {}

/**
 * PNG -> camada. Le os PNGs que o app grava (RGB do editor e do servidor,
 * RGBA e cinza de arquivos antigos), 8 bits, sem entrelacamento. Outros
 * formatos lancam UnsupportedPng, para quem chama tentar outro caminho.
 */
export async function decodeLayerPng(
  bytes: Uint8Array,
): Promise<{ layer: Uint16Array; width: number; height: number }> {
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIGNATURE[i]) throw new UnsupportedPng('Nao e PNG')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let width = 0
  let height = 0
  let channels = 0
  const parts: Uint8Array[] = []
  let at = 8
  while (at + 8 <= bytes.length) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7])
    const data = bytes.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') {
      width = view.getUint32(at + 8)
      height = view.getUint32(at + 12)
      const depth = data[8]
      const color = data[9]
      const interlace = data[12]
      channels = color === 0 ? 1 : color === 2 ? 3 : color === 4 ? 2 : color === 6 ? 4 : 0
      if (depth !== 8 || channels === 0 || interlace !== 0) {
        throw new UnsupportedPng('PNG de ' + depth + ' bits, tipo ' + color)
      }
    } else if (type === 'IDAT') {
      parts.push(data)
    } else if (type === 'IEND') {
      break
    }
    at += 12 + length
  }
  if (!width || !height || parts.length === 0) throw new UnsupportedPng('PNG incompleto')

  const total = parts.reduce((n, p) => n + p.length, 0)
  const joined = new Uint8Array(total)
  let k = 0
  for (const p of parts) {
    joined.set(p, k)
    k += p.length
  }
  const raw = await pump(joined, new DecompressionStream('deflate'))

  // Desfaz os filtros de cada linha (None, Sub, Up, Average, Paeth).
  const bpp = channels
  const stride = width * bpp
  const pixels = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const src = y * (stride + 1) + 1
    const dst = y * stride
    const up = dst - stride
    for (let x = 0; x < stride; x++) {
      const v = raw[src + x]
      const a = x >= bpp ? pixels[dst + x - bpp] : 0
      const b = y > 0 ? pixels[up + x] : 0
      const c = x >= bpp && y > 0 ? pixels[up + x - bpp] : 0
      let p: number
      switch (filter) {
        case 0:
          p = v
          break
        case 1:
          p = v + a
          break
        case 2:
          p = v + b
          break
        case 3:
          p = v + ((a + b) >> 1)
          break
        case 4: {
          const pa = Math.abs(b - c)
          const pb = Math.abs(a - c)
          const pc = Math.abs(a + b - 2 * c)
          p = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
          break
        }
        default:
          throw new UnsupportedPng('Filtro PNG desconhecido: ' + filter)
      }
      pixels[dst + x] = p & 0xff
    }
  }

  const layer = new Uint16Array(width * height)
  if (channels >= 3) {
    for (let i = 0; i < layer.length; i++) layer[i] = pixels[i * channels] | (pixels[i * channels + 1] << 8)
  } else {
    for (let i = 0; i < layer.length; i++) layer[i] = pixels[i * channels]
  }
  return { layer, width, height }
}
