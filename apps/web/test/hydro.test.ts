import { describe, expect, it } from 'vitest'
import type { Territory } from '@valenzia/shared'
import { createMapBase, syncPhases, type MapBase } from '../src/lib/layers'
import {
  DETAIL_SCALE,
  classifySeas,
  detailWater,
  hiddenWater,
  inventName,
  planStructure,
  renameForType,
  waterBodies,
} from '../src/lib/hydro'

/**
 * Mapa 2048x1024 de um planeta do tamanho da Terra, todo de terra. No
 * equador um pixel tem ~380 km2 (~7,5e-7 do planeta): lagoa < 13 px,
 * golfo >= 133 px, mar grande >= 667 px, oceano >= 40 mil px.
 */
const W = 2048
const H = 1024
const R = 6371
const LAND = 1
const WATER = 0

function world() {
  const base = createMapBase(W, H)
  base.terrain.fill(LAND)
  syncPhases(base, [
    { code: WATER, name: 'Mar', phase: 'liquid', color: '#3f7fa5' },
    { code: LAND, name: 'Terra', phase: 'solid', color: '#9b8466' },
  ])
  const territory = new Uint16Array(W * H)
  return { base, territory }
}

function rect(layer: Uint16Array, x0: number, y0: number, x1: number, y1: number, v: number) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) layer[y * W + ((x + W) % W)] = v
}

function disk(layer: Uint16Array, cx: number, cy: number, r: number, v: number) {
  for (let y = cy - r; y <= cy + r; y++)
    for (let x = cx - r; x <= cx + r; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) layer[y * W + x] = v
}

/** Agua + mar pintado na mesma forma. */
function sea(base: MapBase, territory: Uint16Array, slot: number, draw: (l: Uint16Array, v: number) => void) {
  draw(base.terrain, WATER)
  draw(territory, slot)
}

const seaOf = (slot: number, extra: Partial<Territory> = {}): Territory => ({
  id: 'id-' + slot,
  slot,
  name: 'Mar ' + slot,
  kind: 'sea',
  color: '#88ccee',
  ...extra,
})

/** O oceano: a faixa x < 400, de polo a polo (~20% do planeta). */
function ocean(base: MapBase) {
  rect(base.terrain, 0, 0, 399, H - 1, WATER)
}

function classify(build: (base: MapBase, territory: Uint16Array) => void) {
  const { base, territory } = world()
  ocean(base)
  build(base, territory)
  const out = classifySeas(base, territory, [seaOf(5)], R)
  return out.get(5)?.hydro
}

describe('classifySeas: cada forma no seu tipo', () => {
  const Y = 500
  it('oceano: o oceano pintado inteiro', () => {
    expect(classify((b, t) => rect(t, 0, 0, 399, H - 1, 5))).toBe('oceano')
  })
  it('golfo: reentrancia media de boca larga', () => {
    expect(classify((b, t) => sea(b, t, 5, (l, v) => rect(l, 400, Y, 419, Y + 19, v)))).toBe('golfo')
  })
  it('mar aberto: grande e aberto', () => {
    expect(classify((b, t) => sea(b, t, 5, (l, v) => rect(l, 400, Y, 439, Y + 39, v)))).toBe('mar-aberto')
  })
  it('enseada: pequenininha e aberta', () => {
    expect(classify((b, t) => sea(b, t, 5, (l, v) => rect(l, 400, Y, 402, Y + 2, v)))).toBe('enseada')
  })
  it('baia: pequena, de entrada mais estreita', () => {
    expect(
      classify((b, t) =>
        sea(b, t, 5, (l, v) => {
          rect(l, 400, Y - 1, 401, Y + 1, v)
          disk(l, 408, Y, 6, v)
        }),
      ),
    ).toBe('baia')
  })
  it('laguna: quase fechada, com um canal fino', () => {
    expect(
      classify((b, t) =>
        sea(b, t, 5, (l, v) => {
          rect(l, 400, Y, 402, Y, v)
          disk(l, 409, Y, 6, v)
        }),
      ),
    ).toBe('laguna')
  })
  it('mar interior: grande, falando com o oceano por um gargalo', () => {
    expect(
      classify((b, t) =>
        sea(b, t, 5, (l, v) => {
          rect(l, 400, Y, 405, Y + 1, v)
          disk(l, 426, Y, 20, v)
        }),
      ),
    ).toBe('mar-interior')
  })
  it('fiorde: braco longo e fino', () => {
    expect(classify((b, t) => sea(b, t, 5, (l, v) => rect(l, 400, Y, 429, Y + 2, v)))).toBe('fiorde')
  })
  it('estreito: canal entre duas aguas', () => {
    expect(
      classify((b, t) => {
        rect(b.terrain, 460, Y - 60, 599, Y + 60, WATER)
        sea(b, t, 5, (l, v) => rect(l, 400, Y, 459, Y + 7, v))
      }),
    ).toBe('estreito')
  })
})

describe('agua isolada', () => {
  function created(draw: (terrain: Uint16Array) => void) {
    const { base, territory } = world()
    ocean(base)
    draw(base.terrain)
    return planStructure(base, territory, [], R).create.map((c) => c.guess.hydro)
  }
  it('lagoa, lago, mar fechado e rio, cada um no seu tamanho', () => {
    expect(created((t) => rect(t, 1000, 500, 1002, 502, WATER))).toEqual(['lagoa'])
    expect(created((t) => rect(t, 1000, 500, 1009, 509, WATER))).toEqual(['lago'])
    expect(created((t) => rect(t, 1000, 500, 1039, 539, WATER))).toEqual(['mar-fechado'])
    expect(created((t) => rect(t, 1000, 500, 1000, 529, WATER))).toEqual(['rio'])
  })
  it('o oceano e o ruido (< 4 px) nao viram nada', () => {
    expect(created((t) => rect(t, 1000, 500, 1000, 501, WATER))).toEqual([])
  })
  it('um lago que cruza a emenda e um corpo so', () => {
    const { base } = world()
    rect(base.terrain, -5, 500, 4, 509, WATER)
    const bodies = waterBodies(base, R)
    expect(bodies.px).toEqual([100])
  })
})

describe('rio que desagua no mar', () => {
  it('canal fino e comprido saindo do oceano vira rio', () => {
    const { base, territory } = world()
    ocean(base)
    // 2 px de largura, 60 de comprimento, terra adentro a partir da costa.
    rect(base.terrain, 400, 500, 459, 501, WATER)
    const plan = planStructure(base, territory, [], R)
    expect(plan.create.map((c) => c.guess.hydro)).toEqual(['rio'])
    expect(plan.create[0].pixels.length).toBeGreaterThanOrEqual(100)
  })
  it('reentrancia curta e larga nao vira rio', () => {
    const { base, territory } = world()
    ocean(base)
    rect(base.terrain, 400, 500, 415, 505, WATER)
    expect(planStructure(base, territory, [], R).create).toEqual([])
  })
  it('canal com agua dos dois lados e passagem, nao rio', () => {
    const { base, territory } = world()
    ocean(base)
    rect(base.terrain, 460, 400, 700, 600, WATER)
    rect(base.terrain, 400, 500, 459, 501, WATER)
    expect(planStructure(base, territory, [], R).create).toEqual([])
  })
  it('o rio ja catalogado leva a agua nova quando cresce', () => {
    const { base, territory } = world()
    ocean(base)
    rect(base.terrain, 400, 500, 489, 501, WATER)
    rect(territory, 400, 500, 459, 501, 9)
    const plan = planStructure(base, territory, [seaOf(9, { hydro: 'rio', autoName: true })], R)
    expect(plan.create).toEqual([])
    expect(plan.extend.map((e) => e.slot)).toEqual([9])
  })
})

describe('planStructure', () => {
  it('lago que cresceu: a agua nova vai para o mesmo mar', () => {
    const { base, territory } = world()
    rect(base.terrain, 1000, 500, 1019, 509, WATER)
    rect(territory, 1000, 500, 1009, 509, 7)
    const plan = planStructure(base, territory, [seaOf(7, { autoName: true })], R)
    expect(plan.create).toEqual([])
    expect(plan.extend).toHaveLength(1)
    expect(plan.extend[0].slot).toBe(7)
    expect(plan.extend[0].pixels.length).toBe(100)
  })
  it('dois lagos automaticos que se juntaram viram o maior', () => {
    const { base, territory } = world()
    rect(base.terrain, 1000, 500, 1029, 509, WATER)
    rect(territory, 1000, 500, 1019, 509, 7)
    rect(territory, 1020, 500, 1029, 509, 8)
    const auto = { autoName: true, autoHydro: true }
    const plan = planStructure(base, territory, [seaOf(7, auto), seaOf(8, auto)], R)
    expect(plan.merge).toHaveLength(1)
    expect(plan.merge[0].into).toBe(7)
    expect(plan.merge[0].from).toEqual([8])
    expect(plan.merge[0].pixels.length).toBe(100)
  })
  it('mar mexido a mao nunca e engolido', () => {
    const { base, territory } = world()
    rect(base.terrain, 1000, 500, 1029, 509, WATER)
    rect(territory, 1000, 500, 1019, 509, 7)
    rect(territory, 1020, 500, 1029, 509, 8)
    const plan = planStructure(base, territory, [seaOf(7, { autoName: true }), seaOf(8)], R)
    expect(plan.merge).toEqual([])
  })
})

describe('nomes', () => {
  it('tipo + nome inventado, sem repetir', () => {
    let k = 0
    const seq = [0.1, 0.5, 0.9, 0.3, 0.7, 0.2, 0.6]
    const random = () => seq[k++ % seq.length]
    const first = inventName('golfo', new Set(), random)
    expect(first.startsWith('Golfo de ')).toBe(true)
    k = 0
    const second = inventName('golfo', new Set([first.toLowerCase()]), random)
    expect(second).not.toBe(first)
  })
  it('trocar o tipo troca so o prefixo', () => {
    expect(renameForType('Lago de Talvora', 'laguna')).toBe('Laguna de Talvora')
    expect(renameForType('Baía de Mirena', 'mar-interior')).toBe('Mar de Mirena')
    expect(renameForType('Oceano de Ferro', 'golfo')).toBe('Golfo de Ferro')
    expect(renameForType('Mar Elísio', 'golfo')).toBeNull()
  })
})

describe('de longe, rios e lagoas somem', () => {
  const territories: Territory[] = [
    seaOf(1, { hydro: 'rio' }),
    seaOf(2, { hydro: 'lagoa' }),
    seaOf(3, { hydro: 'golfo' }),
    { id: 'p', slot: 9, name: 'Lupinia', kind: 'country', color: '#aa3344' },
  ]
  const neighbors = new Map([
    [1, new Set([9])],
    [2, new Set<number>()],
  ])
  const detail = detailWater(territories, neighbors)
  it('so os miudos entram na lista', () => {
    expect([...detail.keys()]).toEqual([1, 2])
  })
  it('longe: escondidos; perto: todos aparecem', () => {
    expect([...(hiddenWater(detail, 0.3, null) ?? [])]).toEqual([1, 2])
    expect(hiddenWater(detail, DETAIL_SCALE, null)).toBeNull()
  })
  it('o pais selecionado revela os rios dele; o proprio selecionado aparece', () => {
    expect([...(hiddenWater(detail, 0.3, 9) ?? [])]).toEqual([2])
    expect([...(hiddenWater(detail, 0.3, 2) ?? [])]).toEqual([1])
  })
})
