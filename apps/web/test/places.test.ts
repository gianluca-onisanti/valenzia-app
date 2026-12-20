import { describe, expect, it } from 'vitest'
import { distanceKm, formatDistance, nearestSlot, touchingSlots } from '../src/lib/places'
import { citing, mentionToken } from '../src/components/Mentions'
import type { World } from '../src/types'

const R = 6371

describe('distanceKm', () => {
  it('um quarto da volta no equador e um quarto da circunferencia', () => {
    // 360 px de largura: 90 px = 90 graus
    expect(distanceKm(0, 90, 90, 90, 360, 180, R)).toBeCloseTo((Math.PI / 2) * R, 0)
  })
  it('a emenda lateral e perto, nao do outro lado do mundo', () => {
    expect(distanceKm(1, 90, 359, 90, 360, 180, R)).toBeLessThan(250)
  })
  it('perto do polo a distancia horizontal encolhe', () => {
    expect(distanceKm(0, 5, 90, 5, 360, 180, R)).toBeLessThan(distanceKm(0, 90, 90, 90, 360, 180, R) / 5)
  })
})

describe('touchingSlots', () => {
  it('acha quem encosta em quem, inclusive pela emenda', () => {
    const W = 6
    const H = 2
    // a: bioma 1 na coluna 0, bioma 2 na coluna 2; b: mar 9 na coluna 5 e na 3
    const a = new Uint16Array(W * H)
    const b = new Uint16Array(W * H)
    for (let y = 0; y < H; y++) {
      a[y * W] = 1
      a[y * W + 2] = 2
      b[y * W + 5] = 9
      b[y * W + 3] = 9
    }
    const wanted = new Uint8Array(65536)
    wanted[9] = 1
    const out = touchingSlots(a, b, W, H, wanted)
    expect([...(out.get(1) ?? [])]).toEqual([9]) // coluna 0 encosta na 5 pela emenda
    expect([...(out.get(2) ?? [])]).toEqual([9])
  })
})

describe('nearestSlot', () => {
  it('acha o pixel desejado mais perto, dando a volta no mapa', () => {
    const W = 100
    const H = 50
    const layer = new Uint16Array(W * H)
    layer[25 * W + 97] = 7 // 5 px a esquerda de x = 2, pela emenda
    layer[25 * W + 20] = 8 // 18 px a direita
    const wanted = new Uint8Array(65536)
    wanted[7] = 1
    wanted[8] = 1
    expect(nearestSlot(layer, W, H, 2, 25, wanted, 40)?.slot).toBe(7)
    expect(nearestSlot(layer, W, H, 15, 25, wanted, 40)?.slot).toBe(8)
    expect(nearestSlot(layer, W, H, 50, 25, wanted, 10)).toBeNull()
  })
  it('formata a distancia', () => {
    expect(formatDistance(0.84)).toBe('0,8 km')
    expect(formatDistance(1234.4)).toBe('1.234 km')
  })
})

describe('citing', () => {
  it('lista quem menciona o lugar, sem contar ele mesmo', () => {
    const alvo = '11111111-1111-4111-8111-111111111111'
    const world = {
      name: 'T',
      materials: [],
      territories: [
        { id: alvo, slot: 1, name: 'Brazera', kind: 'country', color: '#000', descricao: 'eu: ' + mentionToken('t', alvo, 'Brazera') },
        { id: '22222222-2222-4222-8222-222222222222', slot: 2, name: 'Etar', kind: 'country', color: '#000', descricao: 'vizinha de ' + mentionToken('t', alvo, 'B') },
      ],
      biomes: [{ id: '33333333-3333-4333-8333-333333333333', slot: 1, name: 'Taiga X', type: 'taiga', descricao: 'perto de ' + mentionToken('t', alvo, 'B') }],
      pois: [{ id: '44444444-4444-4444-8444-444444444444', name: 'Ozér', type: 'cidade', x: 0, y: 0, descricao: 'nada' }],
      relief: null,
    } as unknown as World
    expect(citing(world, alvo).map((c) => c.name)).toEqual(['Etar', 'Taiga X'])
  })
})
