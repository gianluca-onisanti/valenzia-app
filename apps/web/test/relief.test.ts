import { describe, expect, it } from 'vitest'
import {
  BIOME_TYPES,
  DEFAULT_RELIEF,
  ELEVATION_OFFSET,
  RELIEF_INFO,
  toElevationValue,
  type BiomeArea,
  type ReliefSettings,
} from '@valenzia/shared'
import { applySuggestion, countRegions } from '../src/lib/applyBiomes'
import { slotOverlap } from '../src/lib/layers'
import { SphereSampler, createNoise3, fbm, ridged } from '../src/lib/noise'
import { GROUND_LAND, GROUND_WATER, generateElevation, type ReliefInput } from '../src/lib/relief'
import {
  ClimateGrid,
  classifyBiome,
  computeClimate,
  seaLevelTemperature,
  suggestBiomes,
  windAtLatitude,
  type BiomePoint,
} from '../src/lib/climate'

const W = 512
const H = 256
const R = 1500

function settings(patch: Partial<ReliefSettings> = {}): ReliefSettings {
  return { ...DEFAULT_RELIEF, seed: 1234, erosion: false, ...patch }
}

/** Um continente retangular (com a volta em x, se `wrap`) e o resto mar. */
function world(x0: number, x1: number, y0 = 40, y1 = 216): { ground: Uint8Array; marks: Uint16Array } {
  const ground = new Uint8Array(W * H).fill(GROUND_WATER)
  for (let y = y0; y < y1; y++) {
    for (let k = x0; k < x1; k++) ground[y * W + (((k % W) + W) % W)] = GROUND_LAND
  }
  return { ground, marks: new Uint16Array(W * H) }
}

function paint(marks: Uint16Array, code: number, x0: number, x1: number, y0: number, y1: number) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) marks[y * W + x] = code
}

function input(ground: Uint8Array, marks: Uint16Array, s = settings()): ReliefInput {
  return { width: W, height: H, radiusKm: R, ground, marks, settings: s }
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

function region(elev: Float32Array, x0: number, x1: number, y0: number, y1: number): number[] {
  const out: number[] = []
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out.push(elev[y * W + x])
  return out
}

describe('ruido', () => {
  it('e deterministico pela semente e fica na faixa', () => {
    const a = createNoise3(7)
    const b = createNoise3(7)
    const c = createNoise3(8)
    let diff = 0
    let max = 0
    for (let i = 0; i < 500; i++) {
      const x = i * 0.37
      const y = i * 0.11
      const z = i * 0.23
      expect(a(x, y, z)).toBe(b(x, y, z))
      diff += Math.abs(a(x, y, z) - c(x, y, z))
      max = Math.max(max, Math.abs(a(x, y, z)), fbm(a, x, y, z, 4), ridged(a, x, y, z, 4))
    }
    expect(diff).toBeGreaterThan(1)
    expect(max).toBeLessThanOrEqual(1.2)
  })

  it('a esfera nao tem emenda: a coluna 0 e a ultima sao vizinhas', () => {
    const s = new SphereSampler(W, H, R)
    const p = new Float64Array(3)
    const q = new Float64Array(3)
    s.point(0, 100, 50, p)
    s.point(W - 1, 100, 50, q)
    const gap = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
    s.point(0, 100, 50, p)
    s.point(1, 100, 50, q)
    const step = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
    expect(gap).toBeCloseTo(step, 6)
  })
})

describe('gerador de altitude', () => {
  it('terra fica acima do mar e o mar abaixo, sempre (montes submarinos inclusive)', () => {
    const { ground, marks } = world(150, 370)
    paint(marks, RELIEF_INFO.cordilheira.code, 160, 180, 60, 200)
    paint(marks, RELIEF_INFO['montes-submarinos'].code, 20, 120, 60, 200)
    paint(marks, RELIEF_INFO.dorsal.code, 400, 430, 30, 230)
    paint(marks, RELIEF_INFO.fossa.code, 440, 460, 30, 230)
    ground[5 * W + 5] = 0 // um pixel de gas
    const elev = generateElevation(input(ground, marks, settings({ erosion: true })))
    for (let i = 0; i < elev.length; i++) {
      if (ground[i] === GROUND_LAND) expect(elev[i]).toBeGreaterThanOrEqual(1)
      else if (ground[i] === GROUND_WATER) expect(elev[i]).toBeLessThanOrEqual(-1)
      else expect(elev[i]).toBe(0)
    }
    // A fossa desce bem mais que a dorsal.
    expect(percentile(region(elev, 442, 458, 60, 200), 0.05)).toBeLessThan(-7000)
    expect(percentile(region(elev, 405, 425, 60, 200), 0.5)).toBeGreaterThan(-3500)
  })

  it('a mesma semente da o mesmo mapa; outra semente, outro', () => {
    const { ground, marks } = world(150, 370)
    paint(marks, RELIEF_INFO.montanhas.code, 200, 240, 80, 180)
    const a = generateElevation(input(ground, marks))
    const b = generateElevation(input(ground, marks))
    const c = generateElevation(input(ground, marks, settings({ seed: 99 })))
    expect(a).toEqual(b)
    let diff = 0
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - c[i])
    expect(diff / a.length).toBeGreaterThan(5)
  })

  it('nao tem degrau na emenda do carrossel', () => {
    const { ground, marks } = world(-80, 80)
    paint(marks, RELIEF_INFO.morros.code, 0, 30, 60, 200)
    for (let y = 60; y < 200; y++) for (let x = W - 30; x < W; x++) marks[y * W + x] = RELIEF_INFO.morros.code
    const elev = generateElevation(input(ground, marks))
    let seam = 0
    let inner = 0
    for (let y = 60; y < 200; y++) {
      seam += Math.abs(elev[y * W] - elev[y * W + W - 1])
      inner += Math.abs(elev[y * W + 20] - elev[y * W + 21])
    }
    expect(seam).toBeLessThan(inner * 2.5 + 140 * 20)
  })

  it('cordilheira > montanhas > morros > colinas', () => {
    const { ground, marks } = world(100, 420)
    const bands: [string, number, number][] = [
      ['cordilheira', 120, 160],
      ['montanhas', 190, 230],
      ['morros', 260, 300],
      ['colinas', 330, 370],
    ]
    for (const [cls, x0, x1] of bands) {
      paint(marks, RELIEF_INFO[cls as 'cordilheira'].code, x0, x1, 60, 200)
    }
    const elev = generateElevation(input(ground, marks))
    const p95 = bands.map(([, x0, x1]) => percentile(region(elev, x0 + 6, x1 - 6, 80, 180), 0.95))
    expect(p95[0]).toBeGreaterThan(p95[1])
    expect(p95[1]).toBeGreaterThan(p95[2])
    expect(p95[2]).toBeGreaterThan(p95[3])
    // A cordilheira chega perto do pico escolhido; as colinas ficam baixas.
    expect(Math.max(...region(elev, 120, 160, 60, 200))).toBeGreaterThan(settings().peak * 0.75)
    expect(p95[3]).toBeLessThan(700)
  })
})

describe('clima', () => {
  it('a mesma latitude 1 km mais alta fica 6,5 °C mais fria', () => {
    const { ground, marks } = world(150, 370)
    const meters = generateElevation(input(ground, marks))
    const climate = computeClimate({
      ...input(ground, marks),
      axialTilt: 23,
      retrograde: false,
      elevation: meters,
    })
    const elevation = new Uint16Array(W * H).fill(toElevationValue(0))
    const y = 100
    elevation[y * W + 200] = toElevationValue(0)
    elevation[y * W + 201] = toElevationValue(1000)
    const grid = new ClimateGrid(climate, elevation)
    // Mesma celula de clima (f = 1 aqui): a diferenca e so a altitude.
    expect(grid.temperatureAt(200, y) - grid.temperatureAt(201, y)).toBeCloseTo(6.5, 0)
    expect(elevation[y * W + 201] - ELEVATION_OFFSET).toBe(1000)
  })

  it('a temperatura cai para os polos; eixo deitado achata a diferenca', () => {
    expect(seaLevelTemperature(0, 23, 0)).toBeCloseTo(27, 5)
    expect(seaLevelTemperature(90, 23, 0)).toBeLessThan(-20)
    expect(seaLevelTemperature(60, 23, 0)).toBeLessThan(seaLevelTemperature(30, 23, 0))
    expect(seaLevelTemperature(90, 80, 0)).toBeGreaterThan(seaLevelTemperature(90, 23, 0))
  })

  it('ventos: alisios de leste, de oeste nas medias latitudes; retrogrado inverte', () => {
    expect(windAtLatitude(15, false)[0]).toBeLessThan(0)
    expect(windAtLatitude(45, false)[0]).toBeGreaterThan(0)
    expect(windAtLatitude(75, false)[0]).toBeLessThan(0)
    expect(windAtLatitude(45, true)[0]).toBeLessThan(0)
  })

  /** Chuva media a oeste e a leste de uma serra norte-sul na faixa dos ventos de oeste. */
  function shadow(retrograde: boolean): { west: number; east: number } {
    const { ground, marks } = world(180, 340, 40, 110)
    const meters = new Float32Array(W * H)
    for (let i = 0; i < meters.length; i++) meters[i] = ground[i] === GROUND_LAND ? 200 : -3000
    // Serra de 3 km no meio do continente (x 250 a 270).
    for (let y = 40; y < 110; y++) for (let x = 250; x < 270; x++) meters[y * W + x] = 3000
    const climate = computeClimate({
      width: W,
      height: H,
      radiusKm: R,
      axialTilt: 23,
      retrograde,
      ground,
      marks,
      elevation: meters,
      settings: settings(),
    })
    const grid = new ClimateGrid(climate, null)
    let west = 0
    let east = 0
    let n = 0
    // 45°N fica na linha 64.
    for (let y = 55; y < 75; y++) {
      for (let x = 215; x < 245; x++) west += grid.rainAt(x, y)
      for (let x = 275; x < 305; x++) east += grid.rainAt(x, y)
      n++
    }
    return { west: west / n, east: east / n }
  }

  it('sombra de chuva: com vento de oeste, o lado oeste da serra chove mais', () => {
    const { west, east } = shadow(false)
    expect(west).toBeGreaterThan(east * 1.4)
  })

  it('rotacao retrograda inverte a sombra de chuva', () => {
    const { west, east } = shadow(true)
    expect(east).toBeGreaterThan(west * 1.4)
  })

  it('a faixa equatorial chove mais que os 25°', () => {
    const { ground, marks } = world(0, 0)
    const meters = new Float32Array(W * H).fill(-4000)
    const climate = computeClimate({
      width: W,
      height: H,
      radiusKm: R,
      axialTilt: 23,
      retrograde: false,
      ground,
      marks,
      elevation: meters,
      settings: settings(),
    })
    const grid = new ClimateGrid(climate, null)
    const equator = grid.rainAt(100, H / 2)
    const subtropic = grid.rainAt(100, Math.round(H / 2 - (25 / 180) * H))
    expect(equator).toBeGreaterThan(subtropic * 2)
  })

  it('sugere biomas so na terra, sem manchas minusculas', () => {
    const { ground, marks } = world(150, 370)
    paint(marks, RELIEF_INFO.cordilheira.code, 200, 220, 50, 200)
    const meters = generateElevation(input(ground, marks))
    const ci = { ...input(ground, marks), axialTilt: 23, retrograde: false, elevation: meters }
    const climate = computeClimate(ci)
    const s = suggestBiomes(ci, climate)
    const types = new Set<number>()
    for (let i = 0; i < s.length; i++) {
      if (ground[i] !== GROUND_LAND) expect(s[i]).toBe(0)
      else {
        expect(s[i]).toBeGreaterThan(0)
        types.add(s[i])
      }
    }
    expect(types.size).toBeGreaterThan(4)
  })
})

describe('regra de biomas', () => {
  const base: BiomePoint = {
    t: 20,
    t0: 20,
    rain: 1000,
    height: 200,
    absLat: 20,
    slope: 10,
    coastKm: 400,
    flow: 0,
    basin: 0,
    side: 0,
    tpi: 0,
    maritime: false,
    patch: 0,
    mark: 0,
  }
  const at = (p: Partial<BiomePoint>) => classifyBiome({ ...base, ...p })

  it('segue o Whittaker para o que nao tem caso especial', () => {
    expect(at({ t: 26, t0: 26, rain: 2600 })).toBe('selva')
    expect(at({ t: 26, t0: 26, rain: 900 })).toBe('savana')
    expect(at({ t: 24, t0: 26, rain: 900, height: 900 })).toBe('cerrado')
    expect(at({ t: 26, t0: 26, rain: 450 })).toBe('mata-seca')
    expect(at({ t: 26, t0: 26, rain: 100 })).toBe('deserto')
    expect(at({ t: 12, t0: 12, rain: 1200 })).toBe('floresta')
    expect(at({ t: 12, t0: 12, rain: 300 })).toBe('estepe')
    expect(at({ t: 12, t0: 12, rain: 600 })).toBe('pradaria')
    expect(at({ t: 15, t0: 15, rain: 600, absLat: 36, maritime: true })).toBe('mediterraneo')
    expect(at({ t: -3, t0: -3, rain: 500, absLat: 60 })).toBe('taiga')
    expect(at({ t: -12, t0: -12, rain: 300, absLat: 72 })).toBe('tundra')
    expect(at({ t: -25, t0: -25, rain: 100, absLat: 85 })).toBe('geleira')
  })

  it('zoneamento de altitude nos tropicos e fora deles', () => {
    expect(at({ t0: 27, t: 1, rain: 1200, height: 4000 })).toBe('paramo')
    expect(at({ t0: 27, t: 1, rain: 500, height: 4000 })).toBe('campo-altitude')
    expect(at({ t0: 27, t: -7, rain: 500, height: 5200 })).toBe('nival')
    expect(at({ t0: 27, t: 14, rain: 2000, height: 2000 })).toBe('floresta-nebular')
    expect(at({ t0: 27, t: 14, rain: 2000, height: 2000, side: 2 })).not.toBe('floresta-nebular')
    expect(at({ t0: 12, t: -1, rain: 900, height: 2000, absLat: 46 })).toBe('tundra-alpina')
  })

  it('costa, alagados e drenagem', () => {
    expect(at({ t0: 26, t: 26, rain: 1800, height: 4, coastKm: 3, slope: 1, flow: 50_000 })).toBe('mangue')
    expect(at({ t0: 22, t: 22, rain: 1200, height: 15, coastKm: 4, slope: 2, patch: -0.5 })).toBe('restinga')
    expect(at({ t: 25, rain: 1500, height: 60, slope: 1, flow: 900_000 })).toBe('varzea')
    expect(at({ t: 12, t0: 12, rain: 900, mark: RELIEF_INFO.baixada.code })).toBe('pantano')
    expect(at({ t: 1, t0: 1, rain: 700, height: 100, slope: 1, basin: 5, absLat: 62 })).toBe('turfeira')
    expect(at({ t: 22, rain: 150, height: 3500, slope: 1, basin: 120 })).toBe('salar')
    expect(at({ t: 24, t0: 24, rain: 120, flow: 40_000 })).toBe('oasis')
    expect(at({ t: 22, t0: 22, rain: 800, flow: 40_000 })).toBe('mata-ciliar')
    expect(at({ t: 10, rain: 900, height: 1500, mark: RELIEF_INFO.vulcao.code })).toBe('vulcanico')
  })
})

describe('aplicar biomas', () => {
  const W2 = 64
  const H2 = 32
  const selva = BIOME_TYPES.indexOf('selva') + 1
  const deserto = BIOME_TYPES.indexOf('deserto') + 1
  let ids = 0
  const newId = () => 'id' + ++ids

  /** Metade esquerda selva, direita deserto; uma faixa pintada a mao no meio. */
  function setup() {
    const suggestion = new Uint8Array(W2 * H2)
    for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) suggestion[y * W2 + x] = x < 32 ? selva : deserto
    const biome = new Uint16Array(W2 * H2)
    for (let y = 0; y < H2; y++) for (let x = 28; x < 36; x++) biome[y * W2 + x] = 1
    const manual: BiomeArea = { id: 'm', slot: 1, name: 'Minha floresta', type: 'floresta' }
    return { suggestion, biome, manual }
  }

  it('nao toca no bioma a mao; cada mancha vira uma area automatica', () => {
    const { suggestion, biome, manual } = setup()
    const r = applySuggestion(biome, suggestion, W2, H2, [manual], newId)
    expect(r.added.map((b) => b.type).sort()).toEqual(['deserto', 'selva'])
    expect(r.added.every((b) => b.auto && b.slot > 1)).toBe(true)
    for (let y = 0; y < H2; y++) for (let x = 28; x < 36; x++) expect(biome[y * W2 + x]).toBe(1)
    expect(r.biomes).toContain(manual)
  })

  it('reaplicar troca so as automaticas; o journal desfaz tudo', () => {
    const { suggestion, biome, manual } = setup()
    const first = applySuggestion(biome, suggestion, W2, H2, [manual], newId)
    const before = biome.slice()
    suggestion.fill(deserto)
    const second = applySuggestion(biome, suggestion, W2, H2, first.biomes, newId)
    expect(second.removed.map((b) => b.slot).sort()).toEqual(first.added.map((b) => b.slot).sort())
    // Dois pedacos de deserto (a faixa a mao corta no meio, mas a volta em x junta): uma area.
    expect(second.added.length).toBe(1)
    expect(second.biomes.filter((b) => !b.auto)).toEqual([manual])
    second.journal.revert(biome)
    expect(biome).toEqual(before)
  })

  it('com a camada de territorio, corta na fronteira: cada area num pais so', () => {
    const { suggestion, biome, manual } = setup()
    // Pais 1 em cima (y < 16), pais 2 embaixo, e uma tirinha de 1 linha do
    // pais 3 (pequena demais para virar area) dentro da selva do pais 1.
    const territory = new Uint16Array(W2 * H2)
    for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) territory[y * W2 + x] = y < 16 ? 1 : 2
    for (let x = 2; x < 6; x++) territory[5 * W2 + x] = 3
    const r = applySuggestion(biome, suggestion, W2, H2, [manual], newId, Math.random, territory)
    // selva e deserto, em cima e embaixo; a tirinha nao vira area propria
    expect(r.added.length).toBe(4)
    const owners = new Map<number, Set<number>>()
    for (let i = 0; i < biome.length; i++) {
      if (biome[i] <= 1) continue
      if (!owners.has(biome[i])) owners.set(biome[i], new Set())
      owners.get(biome[i])!.add(territory[i])
    }
    for (const [slot, set] of owners) {
      if (set.has(3)) continue
      expect([slot, set.size]).toEqual([slot, 1])
    }
    // a tirinha nao tem vizinho do mesmo pais para herdar: fica sem bioma
    expect(biome[5 * W2 + 3]).toBe(0)
  })

  it('soma quanto de cada bioma cai em cada pais', () => {
    const W3 = 8
    const H3 = 2
    const b = new Uint16Array([1, 1, 1, 2, 2, 0, 0, 2, 1, 1, 1, 1, 2, 2, 2, 2])
    const t = new Uint16Array([5, 5, 6, 6, 6, 6, 0, 0, 5, 5, 5, 5, 5, 6, 6, 6])
    const o = slotOverlap(b, t, W3, H3, new Float64Array([1, 10]))
    expect(o.get(1)?.get(5)).toBe(2 + 40)
    expect(o.get(1)?.get(6)).toBe(1)
    expect(o.get(2)?.get(6)).toBe(2 + 30)
    expect(o.get(2)?.get(5)).toBe(10)
    expect(o.get(0)).toBeUndefined()
  })

  it('conta as manchas da sugestao', () => {
    const { suggestion } = setup()
    expect(countRegions(suggestion, W2, H2)).toEqual({ areas: 2, types: 2 })
  })
})
