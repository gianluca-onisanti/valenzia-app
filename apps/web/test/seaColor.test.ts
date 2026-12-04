import { describe, expect, it } from 'vitest'
import { isSeaBlue, seaColor, seaHue, tooClose } from '../src/lib/seaColor'
import { slotNeighbors } from '../src/lib/layers'

/** Sorteio repetivel, para o teste nao depender da sorte. */
function seeded(seed: number) {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

describe('seaColor', () => {
  it('sempre um azul na faixa do mar, nunca vermelho', () => {
    const random = seeded(7)
    for (let i = 0; i < 200; i++) {
      const c = seaColor([], '#5fdbff', random)
      expect(isSeaBlue(c, '#5fdbff')).toBe(true)
      const [r, , b] = [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16))
      expect(b).toBeGreaterThan(r)
    }
  })

  it('agua que nao e azul (lava) nao puxa o mar para o vermelho', () => {
    expect(seaHue('#ff4010')).toBe(205)
    const c = seaColor([], '#ff4010', seeded(3))
    expect(isSeaBlue(c, '#ff4010')).toBe(true)
  })

  it('o novo se distingue dos vizinhos dados', () => {
    const random = seeded(11)
    const neighbors = ['#87c8ed', '#93c5e1']
    for (let i = 0; i < 50; i++) {
      const c = seaColor(neighbors, '#5fdbff', random)
      for (const n of neighbors) expect(tooClose(c, n)).toBe(false)
    }
  })

  it('tooClose: iguais e quase iguais se confundem, azuis diferentes nao', () => {
    expect(tooClose('#87c8ed', '#87c8ed')).toBe(true)
    expect(tooClose('#87c8ed', '#8ac6ea')).toBe(true)
    expect(tooClose('#87c8ed', '#4f8fb5')).toBe(false)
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
