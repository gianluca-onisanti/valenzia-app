import { describe, expect, it } from 'vitest'
import { mentionToken, plainMentions, resolveMention, splitMentions } from '../src/components/Mentions'
import type { World } from '../src/types'

const PAIS = '11111111-1111-4111-8111-111111111111'
const PONTO = '22222222-2222-4222-8222-222222222222'
const SUMIDO = '33333333-3333-4333-8333-333333333333'

const world = {
  name: 'Teste',
  materials: [],
  territories: [{ id: PAIS, slot: 300, name: 'Brazera', kind: 'country', color: '#f39c12' }],
  biomes: [],
  pois: [{ id: PONTO, name: 'Trudilhânia', type: 'capital', x: 10, y: 20 }],
  relief: null,
} as unknown as World

describe('mencoes', () => {
  it('o token leva o tipo, o id e o nome', () => {
    expect(mentionToken('t', PAIS, 'Brazera')).toBe('@[Brazera](t:' + PAIS + ')')
    // colchete e quebra de linha no nome nao quebram o token
    expect(mentionToken('p', PONTO, 'Vila [velha]\nnova')).toBe('@[Vila  velha  nova](p:' + PONTO + ')')
  })

  it('separa texto e mencoes', () => {
    const text = 'A capital é ' + mentionToken('p', PONTO, 'Trudi') + ', em ' + mentionToken('t', PAIS, 'Brazera') + '.'
    expect(splitMentions(text)).toEqual([
      'A capital é ',
      { kind: 'p', id: PONTO, label: 'Trudi' },
      ', em ',
      { kind: 't', id: PAIS, label: 'Brazera' },
      '.',
    ])
    expect(splitMentions('sem nada @ aqui')).toEqual(['sem nada @ aqui'])
  })

  it('mostra o nome atual e, apagado, o nome gravado', () => {
    const text = mentionToken('p', PONTO, 'Nome velho') + ' e ' + mentionToken('t', SUMIDO, 'Reino perdido')
    expect(plainMentions(text, world)).toBe('Trudilhânia e Reino perdido')
    expect(resolveMention(world, 't', PAIS)?.target).toEqual({ kind: 'territory', slot: 300 })
    expect(resolveMention(world, 'p', PONTO)?.target).toEqual({ kind: 'poi', id: PONTO })
    expect(resolveMention(world, 't', SUMIDO)).toBeNull()
  })

  it('resolve regioes e estradas', () => {
    const REG = '44444444-4444-4444-8444-444444444444'
    const EST = '55555555-5555-4555-8555-555555555555'
    const w = {
      ...world,
      regions: [{ id: REG, slot: 1, level: 'regiao', name: 'Balcãs', color: '#aabbcc' }],
      roads: [{ id: EST, name: 'Via Régia', points: [[0, 0], [5, 5]] }],
    } as unknown as World
    expect(splitMentions(mentionToken('r', REG, 'x'))).toEqual([{ kind: 'r', id: REG, label: 'x' }])
    expect(resolveMention(w, 'r', REG)?.target).toEqual({ kind: 'region', level: 'regiao', slot: 1 })
    expect(resolveMention(w, 'e', EST)?.target).toEqual({ kind: 'road', id: EST })
    expect(plainMentions(mentionToken('e', EST, 'velho'), w)).toBe('Via Régia')
  })
})
