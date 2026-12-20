import { describe, expect, it } from 'vitest'
import {
  insertVertex,
  nearestOnRoad,
  nextName,
  poisAlong,
  roadAlpha,
  roadLengthKm,
  roadsVisible,
  slotsAlong,
  snapToPoi,
  splitRoad,
  vertexAt,
  type RoadPoint,
} from '../src/lib/roads'
import type { Poi, Road } from '../src/types'

const W = 360
const H = 180
const R = 6371

const road = (points: RoadPoint[], extra: Partial<Road> = {}): Road => ({ id: 'a', name: 'Rota do Sal', points, ...extra })
const poi = (id: string, x: number, y: number): Poi => ({ id, name: id, type: 'cidade', x, y })

describe('nearestOnRoad', () => {
  it('acha o trecho e o ponto mais perto', () => {
    const hit = nearestOnRoad([[0, 0], [10, 0], [10, 10]], 4, 2, W)!
    expect(hit.seg).toBe(0)
    expect(hit.x).toBeCloseTo(4)
    expect(hit.y).toBeCloseTo(0)
    expect(hit.dist).toBeCloseTo(2)
  })
  it('vale clicando em outra copia do mapa', () => {
    const hit = nearestOnRoad([[0, 0], [10, 0]], 5 + W, 1, W)!
    expect(hit.dist).toBeCloseTo(1)
  })
})

describe('splitRoad', () => {
  it('corta no meio de um trecho: duas estradas com o ponto de corte em comum', () => {
    const r = road([[0, 0], [10, 0], [20, 0]], { descricao: 'Segura' })
    const parts = splitRoad(r, nearestOnRoad(r.points, 5, 1, W)!, 'b')!
    expect(parts[0]).toEqual({ ...r, points: [[0, 0], [5, 0]] })
    expect(parts[1]).toEqual({ id: 'b', name: 'Rota do Sal (2)', points: [[5, 0], [10, 0], [20, 0]], descricao: 'Segura' })
  })
  it('perto de um vertice, corta nele sem repetir ponto', () => {
    const r = road([[0, 0], [10, 0], [20, 0]])
    const parts = splitRoad(r, nearestOnRoad(r.points, 10.2, 0.3, W)!, 'b')!
    expect(parts[0].points).toEqual([[0, 0], [10, 0]])
    expect(parts[1].points).toEqual([[10, 0], [20, 0]])
  })
  it('na ponta nao ha o que cortar', () => {
    const r = road([[0, 0], [10, 0]])
    expect(splitRoad(r, nearestOnRoad(r.points, -3, 0, W)!, 'b')).toBeNull()
  })
  it('o nome do trecho novo conta', () => {
    expect(nextName('Rota')).toBe('Rota (2)')
    expect(nextName('Rota (2)')).toBe('Rota (3)')
  })
})

describe('vertices', () => {
  it('insere no trecho e acha o vertice perto', () => {
    const pts = insertVertex([[0, 0], [10, 0]], 0, 5, 3)
    expect(pts).toEqual([[0, 0], [5, 3], [10, 0]])
    expect(vertexAt(pts, 5.5, 3, 2, W)).toBe(1)
    expect(vertexAt(pts, 50, 50, 2, W)).toBe(-1)
  })
})

describe('roadLengthKm', () => {
  it('soma os trechos pelo globo', () => {
    // 90 graus no equador
    expect(roadLengthKm([[0, 90], [45, 90], [90, 90]], W, H, R)).toBeCloseTo((Math.PI / 2) * R, 0)
  })
  it('atravessando a emenda (x passa de width) e caminho curto', () => {
    expect(roadLengthKm([[358, 90], [362, 90]], W, H, R)).toBeLessThan(500)
  })
})

describe('snapToPoi', () => {
  it('gruda no ponto perto, na copia de quem clicou', () => {
    const pois = [poi('Vermont', 100, 50), poi('Cidia', 2, 50)]
    expect(snapToPoi(101, 52, pois, 4, W)).toMatchObject({ x: 100, y: 50, poi: { id: 'Vermont' } })
    expect(snapToPoi(W + 1, 50, pois, 4, W)).toMatchObject({ x: W + 2, poi: { id: 'Cidia' } })
    expect(snapToPoi(200, 50, pois, 4, W)).toBeNull()
  })
})

describe('slotsAlong e poisAlong', () => {
  it('lista os paises atravessados na ordem e os pontos ligados', () => {
    const w = 10
    const h = 3
    const layer = new Uint16Array(w * h)
    for (let x = 0; x < w; x++) layer[w + x] = x < 3 ? 1 : x < 7 ? 0 : 2
    expect(slotsAlong([[0.5, 1.5], [9.5, 1.5]], layer, w, h)).toEqual([1, 2])
    const pts: RoadPoint[] = [[0, 1], [9, 1]]
    const found = poisAlong(pts, [poi('perto', 5, 1.5), poi('longe', 5, 2.9)], 1, w)
    expect(found.map((p) => p.id)).toEqual(['perto'])
  })
})

describe('visibilidade', () => {
  it('nada de longe, firme a partir do zoom das cidades', () => {
    expect(roadsVisible(1)).toBe(false)
    expect(roadAlpha(2)).toBe(0)
    expect(roadAlpha(3.5)).toBe(1)
    expect(roadAlpha(2.9)).toBeGreaterThan(0)
  })
})
