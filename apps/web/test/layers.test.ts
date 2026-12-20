import { describe, expect, it } from 'vitest'
import { PHASE_BIT } from '@valenzia/shared'
import {
  Journal,
  bucketFill,
  cleanLayer,
  rollColumns,
  seamShift,
  createMapBase,
  fillPolygon,
  fillSlot,
  measurePhases,
  reconcileTerrain,
  rectOf,
  replaceValue,
  stampDisc,
  stampStroke,
  syncPhases,
  terrainSpecks,
  territorySlivers,
} from '../src/lib/layers'
import { toSphere } from '../src/lib/globeLines'

/**
 * Mapa de 8x8: metade esquerda mar (codigo 0, liquido), metade direita terra
 * (codigo 1, solido), e a ultima coluna gas (codigo 2).
 */
function smallWorld() {
  const base = createMapBase(8, 8)
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) base.terrain[y * 8 + x] = x === 7 ? 2 : x >= 4 ? 1 : 0
  }
  syncPhases(base, [
    { code: 0, name: 'Mar', phase: 'liquid', color: '#0000ff' },
    { code: 1, name: 'Terra', phase: 'solid', color: '#00ff00' },
    { code: 2, name: 'Gas', phase: 'gas', color: '#ffff00' },
  ])
  return base
}

const count = (layer: Uint16Array, value: number) => layer.filter((v) => v === value).length

describe('recorte na emenda', () => {
  /** Linha de 20 colunas com o slot 5 nas colunas dadas. */
  const strip = (cols: number[]) => {
    const layer = new Uint16Array(20 * 2)
    for (const x of cols) {
      layer[x] = 5
      layer[20 + x] = 5
    }
    return layer
  }

  it('pais que passa pela emenda e mostrado junto, leste antes do oeste', () => {
    // Colunas 0-2 (pedaco oeste) e 17-19 (pedaco leste): no planeta, vizinhos.
    const layer = strip([0, 1, 2, 17, 18, 19])
    const shift = seamShift(layer, 20, 2, 5)
    expect(shift).toBe(17)
    const rolled = rollColumns(layer, 20, shift)
    // O leste (17-19) vira 0-2 e o oeste (0-2) vira 3-5: seis colunas juntas.
    expect([...rolled.subarray(0, 8)]).toEqual([5, 5, 5, 5, 5, 5, 0, 0])
  })

  it('pais comum, ou espalhado pelo mundo, fica como no mapa', () => {
    expect(seamShift(strip([8, 9, 10]), 20, 2, 5)).toBe(0)
    // Imperio: pedacos espalhados, sem vao que encurte o desenho.
    expect(seamShift(strip([0, 5, 10, 15, 19]), 20, 2, 5)).toBe(0)
  })
})

describe('faxina ao abrir', () => {
  it('conserta so valores invalidos e deixa a tinta pequena de quem existe', () => {
    const layer = new Uint16Array(16 * 16).fill(0)
    // Pais 3 grande, com um pixel trocado em G+1 (3 -> 259) no meio.
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) layer[y * 16 + x] = 3
    layer[3 * 16 + 3] = 259
    // Uma ilhota legitima do pais 4: dois pixels soltos no mar.
    layer[12 * 16 + 12] = 4
    layer[12 * 16 + 13] = 4
    // Um furo de 1px legitimo dentro do pais 3.
    layer[5 * 16 + 5] = 0
    // Respingo invalido no mar.
    layer[14 * 16 + 2] = 260
    const report = cleanLayer(layer, 16, 16, [3, 4])
    expect(layer[3 * 16 + 3]).toBe(3) // reparado
    expect(layer[14 * 16 + 2]).toBe(0) // respingo invalido some
    expect(layer[12 * 16 + 12]).toBe(4) // ilhota fica
    expect(layer[12 * 16 + 13]).toBe(4)
    expect(layer[5 * 16 + 5]).toBe(0) // furo de verdade fica
    expect(report.repaired + report.removed).toBe(2)
  })

  it('segunda abertura nao acha mais nada', () => {
    const layer = new Uint16Array(64)
    layer[9] = 2
    layer[30] = 300
    cleanLayer(layer, 8, 8, [2])
    const again = cleanLayer(layer, 8, 8, [2])
    expect(again.repaired + again.removed).toBe(0)
    expect(layer[9]).toBe(2)
  })
})

describe('balde das regioes (fillSlot)', () => {
  it('pinta o pais inteiro, ilhas incluidas, e o desfazer volta', () => {
    const w = 6
    const owners = new Uint16Array([1, 1, 0, 2, 0, 1, 0, 0, 0, 2, 2, 1])
    const region = new Uint16Array(12)
    region[0] = 7
    const journal = new Journal()
    const dirty = fillSlot(region, owners, w, 1, 3, journal)
    expect(Array.from(region)).toEqual([3, 3, 0, 0, 0, 3, 0, 0, 0, 0, 0, 3])
    expect(dirty).toEqual(rectOf(0, 0, 5, 1))
    journal.revert(region)
    expect(region[0]).toBe(7)
    expect(region[1]).toBe(0)
  })
  it('com Preservar nao toma o que ja e de outra regiao', () => {
    const owners = new Uint16Array([1, 1, 1])
    const region = new Uint16Array([0, 5, 3])
    fillSlot(region, owners, 3, 1, 3, undefined, 3)
    expect(Array.from(region)).toEqual([3, 5, 3])
  })
})

describe('balde num planeta', () => {
  function solid(width: number, height: number) {
    const base = createMapBase(width, height)
    base.terrain.fill(1)
    syncPhases(base, [{ code: 1, name: 'Terra', phase: 'solid', color: '#00ff00' }])
    return base
  }

  it('da a volta no antimeridiano', () => {
    const base = solid(8, 4)
    const territory = new Uint16Array(32).fill(5)
    // So as colunas das pontas estao vazias: no planeta, sao vizinhas.
    for (let y = 0; y < 4; y++) {
      territory[y * 8] = 0
      territory[y * 8 + 7] = 0
    }
    const dirty = bucketFill(territory, base, 0, 1, 9, PHASE_BIT.solid)
    expect(count(territory, 9)).toBe(8)
    expect(dirty).toEqual(rectOf(0, 0, 7, 3))
  })

  it('passa por cima do polo', () => {
    const base = solid(8, 4)
    const territory = new Uint16Array(32).fill(5)
    // Dois pixels da linha de cima, em longitudes opostas (x e x + W/2).
    territory[1] = 0
    territory[5] = 0
    // E dois da linha de baixo.
    territory[3 * 8 + 2] = 0
    territory[3 * 8 + 6] = 0
    bucketFill(territory, base, 1, 0, 9, PHASE_BIT.solid)
    expect(territory[5]).toBe(9)
    expect(territory[3 * 8 + 2]).toBe(0)
    bucketFill(territory, base, 6, 3, 9, PHASE_BIT.solid)
    expect(territory[3 * 8 + 2]).toBe(9)
  })
})

describe('nao invadir vizinhos', () => {
  // Todo solido; o pais 5 ocupa as colunas 0..3, o resto esta vazio.
  function landWithNeighbor() {
    const base = createMapBase(8, 8)
    base.terrain.fill(1)
    syncPhases(base, [{ code: 1, name: 'Terra', phase: 'solid', color: '#00ff00' }])
    const territory = new Uint16Array(64)
    for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) territory[y * 8 + x] = 5
    return { base, territory }
  }
  const all = [
    { x: -1, y: -1 },
    { x: 9, y: -1 },
    { x: 9, y: 9 },
    { x: -1, y: 9 },
  ]

  it('laco protegido por cima do vizinho so pinta o vazio', () => {
    const { base, territory } = landWithNeighbor()
    fillPolygon(territory, base, all, 9, PHASE_BIT.solid, undefined, 9)
    expect(count(territory, 5)).toBe(32)
    expect(count(territory, 9)).toBe(32)
  })

  it('sem protecao o laco come o vizinho, como antes', () => {
    const { base, territory } = landWithNeighbor()
    fillPolygon(territory, base, all, 9, PHASE_BIT.solid)
    expect(count(territory, 9)).toBe(64)
  })

  it('pincel protegido nao entra no vizinho', () => {
    const { base, territory } = landWithNeighbor()
    stampDisc(territory, base, 4, 4, 3, 9, PHASE_BIT.solid, undefined, 9)
    expect(count(territory, 5)).toBe(32)
    expect(count(territory, 9)).toBeGreaterThan(0)
  })

  it('borracha protegida so apaga o proprio pais', () => {
    const { base, territory } = landWithNeighbor()
    for (let y = 0; y < 8; y++) territory[y * 8 + 4] = 9
    fillPolygon(territory, base, all, 0, PHASE_BIT.solid, undefined, 9)
    expect(count(territory, 9)).toBe(0)
    expect(count(territory, 5)).toBe(32)
  })

  it('balde protegido clicado no vizinho nao faz nada', () => {
    const { base, territory } = landWithNeighbor()
    expect(bucketFill(territory, base, 1, 1, 9, PHASE_BIT.solid, undefined, 9)).toBeNull()
    expect(bucketFill(territory, base, 6, 1, 9, PHASE_BIT.solid, undefined, 9)).not.toBeNull()
    expect(count(territory, 5)).toBe(32)
    expect(count(territory, 9)).toBe(32)
  })
})

describe('estencil por fase', () => {
  it('balde de pais so pega no solido', () => {
    const base = smallWorld()
    const territory = new Uint16Array(64)
    const dirty = bucketFill(territory, base, 5, 3, 7, PHASE_BIT.solid)
    expect(dirty).not.toBeNull()
    expect(count(territory, 7)).toBe(3 * 8) // colunas 4..6
    expect(territory[0]).toBe(0)
    expect(territory[7]).toBe(0)
  })

  it('balde clicado fora da fase permitida nao faz nada', () => {
    const base = smallWorld()
    const territory = new Uint16Array(64)
    expect(bucketFill(territory, base, 1, 1, 7, PHASE_BIT.solid)).toBeNull()
    expect(count(territory, 7)).toBe(0)
  })

  it('laco de mar cobrindo tudo so pinta o liquido', () => {
    const base = smallWorld()
    const territory = new Uint16Array(64)
    const square = [
      { x: -1, y: -1 },
      { x: 9, y: -1 },
      { x: 9, y: 9 },
      { x: -1, y: 9 },
    ]
    fillPolygon(territory, base, square, 4, PHASE_BIT.liquid)
    expect(count(territory, 4)).toBe(4 * 8)
    expect(territory[5]).toBe(0)
  })

  it('terreno (estencil null) pinta em qualquer fase, e o diario desfaz', () => {
    const base = smallWorld()
    const journal = new Journal()
    stampDisc(base.terrain, base, 4, 4, 2.5, 1, null, journal)
    expect(base.terrain[4 * 8 + 3]).toBe(1) // era mar
    journal.revert(base.terrain)
    expect(base.terrain[4 * 8 + 3]).toBe(0)
  })
})

describe('pincel fino (raio < 1)', () => {
  it('pinta um pixel so e liga a diagonal pelos lados (4 vizinhos)', () => {
    const W = 40
    const base = createMapBase(W, 40)
    const t = base.terrain
    expect(stampDisc(t, base, 5.2, 5.4, 0.5, 1, null)).toEqual(rectOf(5, 5, 5, 5))
    expect(t.reduce((n, v) => n + (v === 1 ? 1 : 0), 0)).toBe(1)
    t.fill(0)
    const journal = new Journal()
    stampStroke(t, base, 2, 3, 30, 17, 0.5, 1, null, journal)
    const painted = t.reduce((n, v) => n + (v === 1 ? 1 : 0), 0)
    // |dx| + |dy| + 1 pixels: nem mais grosso, nem com buraco.
    expect(painted).toBe(28 + 14 + 1)
    // Um componente so pelos 4 vizinhos.
    const seen = new Set([3 * W + 2])
    const queue = [3 * W + 2]
    while (queue.length) {
      const i = queue.pop()!
      for (const j of [i - 1, i + 1, i - W, i + W]) {
        if (t[j] === 1 && !seen.has(j)) {
          seen.add(j)
          queue.push(j)
        }
      }
    }
    expect(seen.size).toBe(painted)
    expect(t[17 * W + 30]).toBe(1)
    journal.revert(t)
    expect(t.every((v) => v === 0)).toBe(true)
  })
})

describe('reconcileTerrain', () => {
  it('apaga pais que ficou sobre agua e bioma fora do solido', () => {
    const base = smallWorld()
    const territory = new Uint16Array(64)
    const biome = new Uint16Array(64)
    bucketFill(territory, base, 5, 3, 7, PHASE_BIT.solid)
    biome.fill(3)
    // Carva um canal na coluna 5: vira mar.
    for (let y = 0; y < 8; y++) base.terrain[y * 8 + 5] = 0

    const jt = new Journal()
    const jb = new Journal()
    const slotBit = (slot: number) => (slot === 7 ? PHASE_BIT.solid : 0)
    reconcileTerrain(base, territory, biome, rectOf(0, 0, 7, 7), slotBit, jt, jb)

    expect(territory[3 * 8 + 5]).toBe(0) // canal: pais saiu
    expect(territory[3 * 8 + 4]).toBe(7) // terra vizinha: ficou
    expect(biome[3 * 8 + 1]).toBe(0) // mar: sem bioma
    expect(biome[3 * 8 + 4]).toBe(3) // terra: bioma fica
    expect(biome[3 * 8 + 7]).toBe(0) // gas: sem bioma
    jt.revert(territory)
    expect(territory[3 * 8 + 5]).toBe(7)
  })
})

describe('materiais', () => {
  it('excluir troca os pixels pelo substituto', () => {
    const base = smallWorld()
    replaceValue(base.terrain, base.width, 2, 1)
    expect(count(base.terrain, 2)).toBe(0)
    expect(count(base.terrain, 1)).toBe(4 * 8)
  })

  it('mede as fases em pixels e em km2', () => {
    const base = smallWorld()
    const rows = new Float64Array(8).fill(10)
    const totals = measurePhases(base, rows)
    expect(totals.pixels).toEqual({ liquid: 32, solid: 24, gas: 8 })
    expect(totals.km2.gas).toBe(80)
  })
})

describe('terrainSpecks', () => {
  // Mar (0) com um continente (1) de 6x6, uma ilhota de 2 px e, dentro do
  // continente, um lago de 1 px.
  const W = 12
  const H = 10
  const make = () => {
    const t = new Uint16Array(W * H)
    for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) t[y * W + x] = 1
    t[4 * W + 4] = 0
    t[1 * W + 10] = 1
    t[2 * W + 10] = 1
    return t
  }

  it('conta sem mexer', () => {
    const t = make()
    const before = t.slice()
    const report = terrainSpecks(t, W, H, 4)
    expect(report).toMatchObject({ count: 2, pixels: 3 })
    expect(t).toEqual(before)
  })

  it('troca cada mancha pelo material em volta, e o journal desfaz', () => {
    const t = make()
    const before = t.slice()
    const journal = new Journal()
    const report = terrainSpecks(t, W, H, 4, { journal })
    expect(report.count).toBe(2)
    expect(t[4 * W + 4]).toBe(1)
    expect(t[1 * W + 10]).toBe(0)
    expect(t[2 * W + 10]).toBe(0)
    expect(terrainSpecks(t, W, H, 4).count).toBe(0)
    journal.revert(t)
    expect(t).toEqual(before)
  })

  it('nao apaga o que e maior que o limite', () => {
    const t = make()
    expect(terrainSpecks(t, W, H, 1).count).toBe(1)
  })
})

describe('fiapos sem dono', () => {
  const solid = PHASE_BIT.solid
  const bitOf = (slot: number) => (slot === 9 ? PHASE_BIT.liquid : solid)

  it('preenche a franja colada no pais e divide o fiapo entre dois vizinhos', () => {
    const base = smallWorld()
    const territory = new Uint16Array(64)
    // Terra x 4..6. Pais 1 em cima, pais 2 embaixo, uma linha sem dono no meio
    // (y = 3) e uma coluna sem dono na costa (x = 4) da metade de cima.
    for (let y = 0; y < 8; y++) {
      for (let x = 4; x <= 6; x++) territory[y * 8 + x] = y < 3 ? 1 : y > 3 ? 2 : 0
    }
    territory[0 * 8 + 4] = 0
    territory[1 * 8 + 4] = 0
    const counted = territorySlivers(territory, base, 64, bitOf)
    // Dois fiapos: a costa (separada pelo pais 1) e a linha do meio.
    expect(counted.count).toBe(2)
    expect(counted.pixels).toBe(5)
    const journal = new Journal()
    const fixed = territorySlivers(territory, base, 64, bitOf, { journal })
    expect(fixed.pixels).toBe(5)
    // Nada de terra sem dono; o mar continua sem pais.
    for (let i = 0; i < 64; i++) {
      if (base.terrain[i] === 1) expect(territory[i]).not.toBe(0)
      else expect(territory[i]).toBe(0)
    }
    expect(territory[0 * 8 + 4]).toBe(1)
    journal.revert(territory)
    expect(territory[3 * 8 + 5]).toBe(0)
  })

  it('ilha solta e pedaco grande ficam como estao', () => {
    const base = smallWorld()
    const territory = new Uint16Array(64)
    // So a linha de cima e pais: o resto da terra e um pedaco grande.
    for (let x = 4; x <= 6; x++) territory[x] = 1
    expect(territorySlivers(territory, base, 8, bitOf).count).toBe(0)
    // Sem vizinho nenhum (ilha de ninguem): nao conta, de qualquer tamanho.
    expect(territorySlivers(new Uint16Array(64), base, 64, bitOf).count).toBe(0)
  })

  it('mar nao cresce em terra', () => {
    const base = smallWorld()
    const territory = new Uint16Array(64)
    // Todo o mar e do mar 9; a terra toda sem dono encosta nele.
    for (let y = 0; y < 8; y++) for (let x = 0; x <= 3; x++) territory[y * 8 + x] = 9
    expect(territorySlivers(territory, base, 64, bitOf).count).toBe(0)
  })
})

describe('toSphere', () => {
  it('descarta o trecho que corre pela moldura do mapa', () => {
    // Um quadrado encostado na borda esquerda: o lado x=0 e corte, nao costa.
    const loop = Float32Array.from([0, 10, 5, 10, 5, 20, 0, 20])
    const lines = toSphere([loop], 100, 50)
    const points = lines.reduce((n, l) => n + l.length / 3, 0)
    expect(lines.length).toBe(1)
    expect(points).toBe(4)
    for (const l of lines) for (let i = 0; i < l.length; i += 3) {
      expect(Math.hypot(l[i], l[i + 1], l[i + 2])).toBeCloseTo(1, 5)
    }
  })
})
