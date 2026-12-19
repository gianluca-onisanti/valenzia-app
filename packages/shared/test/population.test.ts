import { describe, expect, it } from 'vitest'
import { formatPopulation, formatPopulationExact, parsePopulation } from '../src/population'
import { territorySchema } from '../src/schemas'

describe('populacao', () => {
  it('le o texto do banco como numero', () => {
    expect(parsePopulation('300000')).toBe(300000)
    expect(parsePopulation('300.000 hab.')).toBe(300000)
    expect(parsePopulation('')).toBeUndefined()
    expect(parsePopulation('muitos')).toBeUndefined()
    expect(parsePopulation(null)).toBeUndefined()
  })

  it('mostra curto no canto e inteiro no detalhe', () => {
    expect(formatPopulation(300000)).toBe('300.000 hab.')
    expect(formatPopulation(14_300_000)).toBe('14,3 mi hab.')
    expect(formatPopulation(1_200_000_000)).toBe('1,2 bi hab.')
    expect(formatPopulationExact(1234567)).toBe('1.234.567')
  })

  it('o salvar aceita so inteiro nao negativo', () => {
    const base = { id: crypto.randomUUID(), slot: 300, name: 'Reino', kind: 'country', color: '#aa3344' }
    expect(territorySchema.safeParse({ ...base, populacao: 300000 }).success).toBe(true)
    expect(territorySchema.safeParse({ ...base, populacao: '300000' }).success).toBe(false)
    expect(territorySchema.safeParse({ ...base, populacao: -1 }).success).toBe(false)
    expect(territorySchema.safeParse({ ...base, populacao: 1.5 }).success).toBe(false)
  })
})
