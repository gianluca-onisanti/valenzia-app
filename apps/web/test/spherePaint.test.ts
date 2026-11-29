import { describe, expect, it } from 'vitest'
import { PHASE_BIT } from '@valenzia/shared'
import { Journal, createMapBase, syncPhases } from '../src/lib/layers'
import { stampSphericalDisc, stampSphericalStroke, type Ink } from '../src/lib/spherePaint'

/** Mapa 2:1 todo solido, com uma camada de territorio vazia. */
function world(width = 360, height = 180) {
  const base = createMapBase(width, height)
  base.terrain.fill(1)
  syncPhases(base, [{ code: 1, name: 'Terra', phase: 'solid', color: '#00ff00' }])
  const target = new Uint16Array(width * height)
  const ink: Ink = { target, base, value: 7, allowed: PHASE_BIT.solid, journal: new Journal(), keep: null }
  return { base, target, ink }
}

const deg = (d: number) => (d * Math.PI) / 180
const painted = (layer: Uint16Array) => layer.reduce((n, v) => n + (v === 7 ? 1 : 0), 0)

describe('pincel esferico', () => {
  it('no equador e um disco como o plano', () => {
    const { target, ink } = world()
    // 1 pixel = 1 grau; raio de 10 graus ~ pi * 10^2 pixels.
    stampSphericalDisc(ink, 0, 0, deg(10))
    const n = painted(target)
    expect(n).toBeGreaterThan(Math.PI * 100 * 0.9)
    expect(n).toBeLessThan(Math.PI * 100 * 1.1)
  })

  it('perto do polo se alarga no mapa e engole a linha de cima inteira', () => {
    const { target, ink } = world()
    stampSphericalDisc(ink, 0, deg(85), deg(10))
    // A linha 0 (89,5 graus) esta dentro do disco: pintada de ponta a ponta.
    for (let x = 0; x < 360; x++) expect(target[x]).toBe(7)
    // A area na esfera continua a de um disco de 10 graus: no mapa, os
    // pixels de alta latitude valem menos, entao sao muitos mais.
    expect(painted(target)).toBeGreaterThan(Math.PI * 100 * 2)
  })

  it('da a volta no antimeridiano', () => {
    const { target, ink } = world()
    const dirty = stampSphericalDisc(ink, deg(178), 0, deg(5))
    const row = 90 * 360
    expect(target[row + 359]).toBe(7) // lado direito do mapa
    expect(target[row + 1]).toBe(7) // continua do lado esquerdo
    expect(target[row + 180]).toBe(0)
    expect(dirty?.x0).toBe(0)
    expect(dirty?.x1).toBe(359)
  })

  it('traco por grande circulo e desfeito pelo diario', () => {
    const { target, ink } = world()
    stampSphericalStroke(ink, [deg(-30), deg(20)], [deg(30), deg(20)], deg(2))
    // O grande circulo entre os dois pontos sobe acima de 20 graus no meio.
    const y20 = Math.round(90 - 20 - 0.5)
    const y23 = Math.round(90 - 23 - 0.5)
    expect(target[y23 * 360 + 180]).toBe(7)
    expect(target[y20 * 360 + 180 - 30]).toBe(7)
    ink.journal.revert(target)
    expect(painted(target)).toBe(0)
  })

  it('respeita estencil e protecao de vizinhos', () => {
    const { base, target, ink } = world()
    // Metade do mapa e mar: o pais nao pega la.
    syncPhases(base, [
      { code: 1, name: 'Terra', phase: 'solid', color: '#00ff00' },
      { code: 0, name: 'Mar', phase: 'liquid', color: '#0000ff' },
    ])
    for (let y = 0; y < 180; y++) for (let x = 0; x < 180; x++) base.terrain[y * 360 + x] = 0
    // E um vizinho (slot 5) a direita do centro.
    for (let y = 0; y < 180; y++) for (let x = 185; x < 200; x++) target[y * 360 + x] = 5
    stampSphericalDisc({ ...ink, keep: 7 }, 0, 0, deg(15))
    const row = 90 * 360
    expect(target[row + 175]).toBe(0) // mar
    expect(target[row + 182]).toBe(7)
    expect(target[row + 190]).toBe(5) // vizinho preservado
  })
})
