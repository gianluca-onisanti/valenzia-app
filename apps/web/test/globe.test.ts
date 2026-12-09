import { describe, expect, it } from 'vitest'
import { moistureGrid } from '../src/lib/globeGL'
import { LineSet, toSphere } from '../src/lib/globeLines'

describe('umidade das nuvens', () => {
  const W = 256
  const H = 128
  const liquid = new Uint8Array(65536)
  liquid[2] = 1

  it('mar inteiro e todo umido; terra inteira, todo seco', () => {
    const sea = moistureGrid(new Uint16Array(W * H).fill(2), W, H, liquid)
    const land = moistureGrid(new Uint16Array(W * H).fill(1), W, H, liquid)
    expect(sea.every((v) => v === 255)).toBe(true)
    expect(land.every((v) => v === 0)).toBe(true)
  })

  it('a umidade entra pela costa e da a volta na emenda', () => {
    // Mar so numa faixa colada na borda esquerda do mapa.
    const terrain = new Uint16Array(W * H).fill(1)
    for (let y = 0; y < H; y++) for (let x = 0; x < 16; x++) terrain[y * W + x] = 2
    const g = moistureGrid(terrain, W, H, liquid)
    const row = 128 * 512
    // Do outro lado da emenda (a direita do mapa) ja chega umidade...
    expect(g[row + 511]).toBeGreaterThan(40)
    // ...e longe do mar, no meio do mapa, nao.
    expect(g[row + 256]).toBe(0)
  })
})

describe('linhas do globo com niveis de detalhe', () => {
  // Um anel de 2000 pontos, um por pixel, numa linha do mapa.
  const ring: number[] = []
  for (let x = 100; x < 2100; x++) ring.push(x, 1000)
  const lines = toSphere([Float32Array.from(ring)], 4096, 2048)

  it('de longe guarda menos pontos, sempre com as pontas', () => {
    const set = new LineSet(lines, 4096)
    const points = (density: number) => set.at(density).reduce((n, c) => n + c.pts.length / 3, 0)
    const near = points(2)
    const far = points(0.05)
    expect(near).toBeGreaterThanOrEqual(2000)
    expect(far).toBeLessThan(near / 8)
    const chunks = set.at(0.05)
    const lastChunk = chunks[chunks.length - 1].pts
    const lastLine = lines[lines.length - 1]
    expect(Array.from(lastChunk.slice(-3))).toEqual(Array.from(lastLine.slice(-3)))
  })
})
