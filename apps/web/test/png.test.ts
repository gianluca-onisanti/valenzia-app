import { describe, expect, it } from 'vitest'
import { decodeLayerPng, encodeLayerPng } from '../src/lib/png'
import {
  decodeLayerPng as serverDecode,
  encodeLayerPng as serverEncode,
} from '../../api/src/terrain/codec'

/** Camada com chapados, bordas e valores acima de 255 (slot no canal G). */
function sample(w: number, h: number): Uint16Array {
  const layer = new Uint16Array(w * h)
  let seed = 7
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (x < w / 3) layer[i] = 0
      else if (x < (2 * w) / 3) layer[i] = y < h / 2 ? 1 : 300
      else layer[i] = Math.floor(rand() * 2000)
    }
  }
  return layer
}

describe('PNG das camadas, sem canvas', () => {
  it('ida e volta exata no editor', async () => {
    const layer = sample(97, 41)
    const blob = await encodeLayerPng(layer, 97, 41)
    const back = await decodeLayerPng(new Uint8Array(await blob.arrayBuffer()))
    expect([back.width, back.height]).toEqual([97, 41])
    expect(Array.from(back.layer)).toEqual(Array.from(layer))
  })

  it('o servidor le o PNG do editor bit a bit', async () => {
    const layer = sample(64, 33)
    const blob = await encodeLayerPng(layer, 64, 33)
    const back = await serverDecode(Buffer.from(await blob.arrayBuffer()))
    expect(Array.from(back.layer)).toEqual(Array.from(layer))
  })

  it('o editor le o PNG do servidor (filtros adaptativos do sharp)', async () => {
    const layer = sample(128, 50)
    const png = await serverEncode(layer, 128, 50)
    const back = await decodeLayerPng(new Uint8Array(png))
    expect(Array.from(back.layer)).toEqual(Array.from(layer))
  })
})
