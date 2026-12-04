import { describe, expect, it } from 'vitest'
import { labelAnchors, labelSize, layoutLabels, type CountryLabelIn } from '../src/lib/labels'

function paint(layer: Uint16Array, w: number, x0: number, y0: number, x1: number, y1: number, v: number) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) layer[y * w + x] = v
}

describe('labelAnchors', () => {
  it('poe o nome de um pais em C no miolo, nao no buraco', () => {
    const w = 100
    const h = 100
    const layer = new Uint16Array(w * h)
    // C: barra vertical grossa a esquerda e dois bracos finos.
    paint(layer, w, 10, 10, 40, 90, 1)
    paint(layer, w, 40, 10, 90, 20, 1)
    paint(layer, w, 40, 80, 90, 90, 1)
    const a = labelAnchors(layer, w, h).get(1)!
    expect(layer[a.anchor[1] * w + a.anchor[0]]).toBe(1)
    expect(a.anchor[0]).toBeGreaterThanOrEqual(18)
    expect(a.anchor[0]).toBeLessThanOrEqual(32)
    expect(a.radius).toBeGreaterThan(10)
  })

  it('num pais comprido e fino, fica no meio e nao numa ponta', () => {
    const w = 200
    const h = 40
    const layer = new Uint16Array(w * h)
    paint(layer, w, 20, 15, 180, 24, 2)
    const a = labelAnchors(layer, w, h).get(2)!
    expect(Math.abs(a.anchor[0] - 100)).toBeLessThan(10)
    expect(a.span).toBe(161)
  })

  it('pais que cruza a emenda: o nome vai para a parte maior, e a largura da a volta', () => {
    const w = 200
    const h = 60
    const layer = new Uint16Array(w * h)
    paint(layer, w, 150, 10, 199, 50, 3)
    paint(layer, w, 0, 20, 9, 40, 3)
    const a = labelAnchors(layer, w, h).get(3)!
    expect(a.anchor[0]).toBeGreaterThanOrEqual(150)
    // Na linha do ponto a faixa continua do outro lado.
    if (a.anchor[1] >= 20 && a.anchor[1] <= 40) expect(a.span).toBe(60)
  })
})

describe('labelSize', () => {
  it('cresce devagar: um pais 16x maior ganha poucos pixels de letra', () => {
    const small = labelSize(40)
    const big = labelSize(640)
    expect(small).toBe(10)
    expect(big).toBeLessThanOrEqual(18)
    expect(big - small).toBeLessThan(9)
  })
})

describe('layoutLabels', () => {
  const view = { x: 0, y: 0, scale: 1, w: 1000, h: 600, mapWidth: 1000 }
  /** Cada letra mede 0,6 do tamanho (mais o espacamento). */
  const measure = (text: string, size: number, _sea: boolean, tracking: number) =>
    text.length * (size * 0.6 + tracking)
  const country = (slot: number, name: string, x: number, y: number, area: number): CountryLabelIn => ({
    slot,
    name,
    sea: false,
    anchor: [x, y],
    area,
    span: Math.sqrt(area),
    selected: false,
  })

  it('dois nomes no mesmo lugar: o do pais maior fica, o outro desvia ou some', () => {
    const out = layoutLabels(
      [country(1, 'Alfa', 300, 300, 200 * 200), country(2, 'Beta', 305, 300, 60 * 60)],
      [],
      view,
      measure,
      null,
    )
    const a = out.countries.find((c) => c.slot === 1)!
    expect(a.x).toBeCloseTo(300, 0)
    const b = out.countries.find((c) => c.slot === 2)
    if (b) {
      const overlap = a.box.x0 < b.box.x1 && b.box.x0 < a.box.x1 && a.box.y0 < b.box.y1 && b.box.y0 < a.box.y1
      expect(overlap).toBe(false)
    }
  })

  it('nao deixa o nome sair pela borda direita do mapa', () => {
    const out = layoutLabels([country(1, 'Imperio Muito Comprido', 995, 300, 120 * 120)], [], view, measure, null)
    const c = out.countries[0]
    expect(c.box.x1).toBeLessThanOrEqual(1000 + 3)
  })

  it('dando a volta: o nome cruza a emenda e aparece em cada copia visivel', () => {
    // Mapa de 600 numa tela de 1000: copias 0 e 1 aparecem.
    const wrapView = { ...view, mapWidth: 600, wrap: true }
    const out = layoutLabels([country(1, 'Brazera', 595, 300, 120 * 120)], [], wrapView, measure, null)
    const xs = out.countries.map((c) => c.x).sort((p, q) => p - q)
    expect(xs).toHaveLength(2)
    // Sem empurrar para dentro: o nome fica centrado no ponto, em cima da emenda.
    expect(xs[0]).toBeCloseTo(595, 0)
    expect(xs[1]).toBeCloseTo(1195 - 0, 0)
  })

  it('nome longo em pais estreito quebra em duas linhas', () => {
    const out = layoutLabels(
      [{ ...country(1, 'Imperio Contemporaneo de Musa', 400, 300, 90 * 90), span: 90 }],
      [],
      view,
      measure,
      null,
    )
    expect(out.countries[0].lines.length).toBe(2)
  })

  it('nome de ponto troca de lado quando o da direita esta ocupado, e some se nao cabe', () => {
    const pois = [
      { id: 'a', name: 'Capital', x: 500, y: 100, rank: 0, selected: false },
      { id: 'b', name: 'Forte', x: 640, y: 100, rank: 4, selected: false },
      { id: 'c', name: 'Ruina', x: 610, y: 100, rank: 5, selected: false },
    ]
    const out = layoutLabels([], pois, view, measure, (t) => t.length * 7)
    expect(out.poiSides.get('a')).toBe('right')
    expect(out.poiSides.get('b')).toBe('right')
    expect(out.poiSides.get('c')).toBe(null)
  })
})
