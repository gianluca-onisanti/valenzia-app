import { describe, expect, it } from 'vitest'
import { SEA_FALLBACK, seaColorOf, withSeaWater } from '../src/lib/seaColor'
import type { Material, Territory } from '../src/types'
import { slotNeighbors } from '../src/lib/layers'

const water = { code: 1, name: 'Mar', color: '#5fdbff', phase: 'liquid' } as Material
const land = { code: 2, name: 'Terra', color: '#8a7', phase: 'solid' } as Material
const t = (slot: number, kind: Territory['kind'], color: string) =>
  ({ id: String(slot), slot, name: 'T' + slot, kind, color }) as Territory

describe('cor dos mares', () => {
  it('todo mar fica com a cor da agua; pais nao muda', () => {
    const world = {
      materials: [land, water],
      territories: [t(1, 'sea', '#87c8ed'), t(2, 'sea', '#4f8fb5'), t(3, 'country', '#ff0000')],
    }
    const out = withSeaWater(world)
    expect(out.territories.map((x) => x.color)).toEqual(['#5fdbff', '#5fdbff', '#ff0000'])
    // Ja na cor da agua: o mesmo objeto (nada para redesenhar).
    expect(withSeaWater(out)).toBe(out)
  })

  it('sem agua no corpo, um azul de mar', () => {
    expect(seaColorOf([land])).toBe(SEA_FALLBACK)
    expect(seaColorOf([land, water])).toBe('#5fdbff')
  })
})

describe('slotNeighbors', () => {
  it('liga quem se toca, inclusive pela emenda, e ignora o vazio', () => {
    const w = 10
    const h = 4
    const layer = new Uint16Array(w * h)
    // 1 | 2 lado a lado; 3 sozinho, separado por vazio; 4 na coluna 9 toca 1 na coluna 0.
    for (let y = 0; y < 2; y++) {
      layer[y * w + 0] = 1
      layer[y * w + 1] = 1
      layer[y * w + 2] = 2
      layer[y * w + 9] = 4
    }
    layer[3 * w + 5] = 3
    const n = slotNeighbors(layer, w, h)
    expect([...(n.get(1) ?? [])].sort()).toEqual([2, 4])
    expect([...(n.get(2) ?? [])]).toEqual([1])
    expect(n.get(3)).toBeUndefined()
  })
})
