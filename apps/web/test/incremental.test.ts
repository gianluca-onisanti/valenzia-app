import { describe, expect, it } from 'vitest'
import { anchorsCrop, cropSlots, neighborsCrop, traceCrop } from '../src/lib/incremental'
import { labelAnchors } from '../src/lib/labels'
import { measureSlots, slotNeighbors } from '../src/lib/layers'
import { traceLayer } from '../src/lib/trace'

const W = 200
const H = 100

/** Tres paises: um quadrado, um anel com furo e um que cruza a emenda. */
function world(): Uint16Array {
  const layer = new Uint16Array(W * H)
  const fill = (slot: number, x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) layer[y * W + ((x + W) % W)] = slot
  }
  fill(1, 20, 20, 50, 45)
  fill(2, 80, 10, 130, 60)
  fill(0, 95, 25, 110, 40)
  fill(3, -15, 60, 12, 80)
  fill(4, 51, 20, 70, 45) // vizinho do 1
  return layer
}

const boxesOf = (layer: Uint16Array) =>
  new Map([...measureSlots(layer, W)].map(([slot, s]) => [slot, s.bbox]))

describe('recorte dos slots tocados', () => {
  it('contorno e nome no recorte batem com o calculo do mapa inteiro', () => {
    const layer = world()
    const full = traceLayer(layer, W, H)
    const anchors = labelAnchors(layer, W, H)
    for (const slot of [1, 2, 3]) {
      const crop = cropSlots(layer, W, H, new Set([slot]), boxesOf(layer))
      expect(crop).not.toBeNull()
      const loops = traceCrop(crop!)
      expect([...loops.keys()]).toEqual([slot])
      expect(loops.get(slot)!.map((l) => [...l])).toEqual(full.get(slot)!.map((l) => [...l]))
      expect(anchorsCrop(crop!, layer, W).get(slot)).toEqual(anchors.get(slot))
    }
  })

  it('o vizinho que nao foi tocado fica de fora do recorte', () => {
    const layer = world()
    const crop = cropSlots(layer, W, H, new Set([1]), boxesOf(layer))!
    expect(crop.layer.includes(4)).toBe(false)
    expect(crop.x0).toBe(19)
    expect(crop.width).toBe(33)
  })

  it('quem encosta na emenda leva a largura toda', () => {
    const layer = world()
    const crop = cropSlots(layer, W, H, new Set([3]), boxesOf(layer))!
    expect(crop.x0).toBe(0)
    expect(crop.width).toBe(W)
  })

  it('slot que sumiu: recorte vazio; recorte grande demais: null', () => {
    const layer = world()
    const gone = cropSlots(layer, W, H, new Set([9]), boxesOf(layer))!
    expect(gone.width).toBe(0)
    const big = new Uint16Array(W * H).fill(5)
    expect(cropSlots(big, W, H, new Set([5]), boxesOf(big))).toBeNull()
  })

  it('vizinhos refeitos so em volta do tocado batem com o mapa inteiro', () => {
    const layer = world()
    const before = slotNeighbors(layer, W, H)
    // O 4 avanca sobre o 1 e encosta no 2; o 1 perde a faixa do meio.
    const boxes = boxesOf(layer)
    for (let y = 30; y <= 35; y++) for (let x = 40; x <= 85; x++) layer[y * W + x] = 4
    const touched = new Set([1, 4, 2])
    const box = { x0: 40, y0: 30, x1: 85, y1: 35 }
    const grown = new Map(
      [...touched].map((s) => {
        const b = boxes.get(s)!
        return [s, { x0: Math.min(b.x0, box.x0), y0: Math.min(b.y0, box.y0), x1: Math.max(b.x1, box.x1), y1: Math.max(b.y1, box.y1) }]
      }),
    )
    const crop = cropSlots(layer, W, H, touched, grown)!
    const got = neighborsCrop(layer, W, crop, touched, before)
    const want = slotNeighbors(layer, W, H)
    const norm = (m: Map<number, Set<number>>) =>
      [...m].map(([k, v]) => [k, [...v].sort()] as const).sort((a, b) => a[0] - b[0])
    expect(norm(got)).toEqual(norm(want))
  })
})
