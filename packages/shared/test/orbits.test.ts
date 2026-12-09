import { describe, expect, it } from 'vitest'
import {
  angularSizeDeg,
  compareMoons,
  dayHours,
  lockFreeOrbitKm,
  moonReport,
  orbitForPeriodKm,
  orbitalPeriodHours,
  rocheKm,
  tidalLockYears,
  tideVsMoon,
} from '../src/orbits'

const EARTH = 5.972e24
const MOON = 7.342e22

describe('orbitas', () => {
  it('a Lua leva ~27,3 dias para dar a volta na Terra', () => {
    const h = orbitalPeriodHours(EARTH, MOON, 384400)
    expect(h / 24).toBeCloseTo(27.3, 0)
    expect(orbitForPeriodKm(EARTH, MOON, h)).toBeCloseTo(384400, -1)
  })

  it('limite de Roche da Terra para a Lua: ~18 mil km (fluida)', () => {
    const r = rocheKm(6371, 5.51, 3.34)
    expect(r.fluid).toBeGreaterThan(17000)
    expect(r.fluid).toBeLessThan(19500)
    expect(r.rigid).toBeLessThan(r.fluid)
  })

  it('o travamento cresce com a sexta potencia da distancia, e o inverso bate', () => {
    const near = tidalLockYears(100000, 1737, MOON, EARTH)
    const far = tidalLockYears(200000, 1737, MOON, EARTH)
    expect(far / near).toBeCloseTo(64, 5)
    expect(lockFreeOrbitKm(1737, MOON, EARTH, near)).toBeCloseTo(100000, -1)
  })

  it('a Lua: mare 1 e meio grau no ceu', () => {
    expect(tideVsMoon(MOON, 384400)).toBeCloseTo(1, 5)
    expect(angularSizeDeg(1737, 384400 - 6371)).toBeCloseTo(0.527, 2)
  })

  it('uma lua pequena perto de um planeta tipo Terra: travada, com dia de ~1 dia', () => {
    const r = moonReport(7856, 1220, 43000)
    expect(r.insideRoche).toBe(false)
    expect(r.locked).toBe(true)
    expect(r.periodHours).toBeGreaterThan(12)
    expect(r.periodHours).toBeLessThan(30)
    expect(r.lockFreeKm).toBeGreaterThan(43000)
    // Perto demais: dentro do limite de Roche.
    expect(moonReport(7856, 1220, 15000).insideRoche).toBe(true)
  })

  it('o dia para o globo: escolhido, 24 h num planeta, o mes numa lua travada', () => {
    expect(dayHours({ parentId: null, rotationHours: null, radiusKm: 6371, orbitKm: null })).toBe(24)
    expect(dayHours({ parentId: null, rotationHours: 10, radiusKm: 6371, orbitKm: null })).toBe(10)
    expect(dayHours({ parentId: 'p', rotationHours: null, radiusKm: 1220, orbitKm: null })).toBeNull()
    const locked = dayHours({ parentId: 'p', rotationHours: null, radiusKm: 1220, orbitKm: 43000 }, { radiusKm: 7856 })
    expect(locked).toBeCloseTo(moonReport(7856, 1220, 43000).periodHours, 5)
  })

  it('as luas em ordem: da mais perto para a mais longe; sem distancia no fim, pelo nome', () => {
    const moons = [
      { name: 'Zeta', orbitKm: null },
      { name: 'Longe', orbitKm: 400000 },
      { name: 'Alfa', orbitKm: null },
      { name: 'Perto', orbitKm: 43000 },
    ]
    expect([...moons].sort(compareMoons).map((m) => m.name)).toEqual(['Perto', 'Longe', 'Alfa', 'Zeta'])
  })
})
