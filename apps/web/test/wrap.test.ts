import { describe, expect, it } from 'vitest'
import { nearestCopy, visibleCopies, wrapOffsets, wrapX } from '../src/lib/wrap'
import { traceLayer } from '../src/lib/trace'

describe('wrap', () => {
  it('wrapX traz qualquer copia para o mapa', () => {
    expect(wrapX(10, 100)).toBe(10)
    expect(wrapX(-1, 100)).toBe(99)
    expect(wrapX(250, 100)).toBe(50)
    expect(wrapX(-200, 100)).toBe(0)
  })

  it('wrapOffsets: um trecho que cruza a emenda pinta dos dois lados', () => {
    expect(wrapOffsets(10, 20, 100)).toEqual([0])
    expect(wrapOffsets(95, 105, 100)).toEqual([0, -100])
    expect(wrapOffsets(-5, 5, 100)).toEqual([100, 0])
    expect(wrapOffsets(310, 320, 100)).toEqual([-300])
  })

  it('visibleCopies cobre a tela inteira', () => {
    // Copia de 400 px comecando em -100: a tela de 1000 ve as copias 0, 1 e 2.
    expect(visibleCopies(-100, 400, 1000)).toEqual([0, 1, 2])
    expect(visibleCopies(300, 400, 1000)).toEqual([-1, 0, 1])
  })

  it('nearestCopy escolhe a copia mais perto, sem atravessar o mundo', () => {
    expect(nearestCopy(10, 95, 100)).toBe(110)
    expect(nearestCopy(10, 40, 100)).toBe(10)
    expect(nearestCopy(90, -20, 100)).toBe(-10)
  })
})

describe('contorno na moldura', () => {
  it('canto na lateral fica vivo: a metade de um pais encaixa na outra', () => {
    const w = 40
    const h = 30
    const layer = new Uint16Array(w * h)
    // Faixa encostada na borda esquerda, de y 10 a 19.
    for (let y = 10; y < 20; y++) for (let x = 0; x < 12; x++) layer[y * w + x] = 1
    const [ring] = traceLayer(layer, w, h).get(1)!
    const pts: [number, number][] = []
    for (let i = 0; i < ring.length; i += 2) pts.push([ring[i], ring[i + 1]])
    // Os dois cantos na moldura estao la, exatos, e nada fica perto da
    // moldura sem estar nela (seria o entalhe do arredondamento).
    expect(pts).toContainEqual([0, 10])
    expect(pts).toContainEqual([0, 20])
    expect(pts.filter(([x]) => x > 0 && x < 1.5)).toHaveLength(0)
  })
})
