import { describe, expect, it } from 'vitest'
import { frameBetween, frameDuration, frameFor, wrappedExtent, type FrameTarget } from '../src/lib/framing'

const view = { w: 1000, h: 800 }
const W = 4096

function target(x0: number, y0: number, x1: number, y1: number, extra: Partial<FrameTarget> = {}): FrameTarget {
  return {
    bbox: { x0, y0, x1, y1 },
    anchor: [Math.round((x0 + x1) / 2), Math.round((y0 + y1) / 2)],
    span: x1 - x0 + 1,
    area: (x1 - x0 + 1) * (y1 - y0 + 1),
    ...extra,
  }
}

/** O ponto do mapa que fica no centro da tela. */
function center(f: { x: number; y: number; scale: number }) {
  return [(view.w / 2 - f.x) / f.scale, (view.h / 2 - f.y) / f.scale]
}

describe('frameFor', () => {
  it('centraliza a caixa do pais', () => {
    const f = frameFor(target(1000, 500, 1199, 599), W, view, 0.1, 10)
    const [cx, cy] = center(f)
    expect(cx).toBeCloseTo(1100, 5)
    expect(cy).toBeCloseTo(550, 5)
    // 200 de largura em 60% de 1000 px: escala 3.
    expect(f.scale).toBeCloseTo(3, 5)
  })

  it('pais maior, zoom menor (proporcional)', () => {
    const small = frameFor(target(1000, 500, 1099, 599), W, view, 0.1, 10)
    const big = frameFor(target(1000, 500, 1399, 899), W, view, 0.1, 10)
    expect(big.scale).toBeLessThan(small.scale)
    expect(big.scale / small.scale).toBeCloseTo(0.25, 5)
  })

  it('respeita os limites de zoom', () => {
    expect(frameFor(target(10, 10, 12, 12), W, view, 0.1, 4).scale).toBe(4)
    expect(frameFor(target(0, 0, 4000, 2000), W, view, 0.25, 4).scale).toBe(0.25)
  })

  it('quem cruza a emenda centra no ponto mais fundo, com a largura da linha dele', () => {
    const f = frameFor(target(0, 300, W - 1, 499, { anchor: [40, 400], span: 300, area: 40000 }), W, view, 0.1, 10)
    const [cx, cy] = center(f)
    expect(cx).toBeCloseTo(40.5, 5)
    expect(cy).toBeCloseTo(400, 5)
    expect(f.scale).toBeCloseTo(2, 5) // 600 px / 300
  })
})

describe('frameBetween', () => {
  const from = { x: 0, y: 0, scale: 0.25 }
  const to = frameFor(target(2000, 1000, 2099, 1099), W, view, 0.1, 10)

  it('comeca e termina nos extremos', () => {
    expect(frameBetween(from, to, view, 0)).toEqual(from)
    expect(frameBetween(from, to, view, 1)).toEqual(to)
  })

  it('a escala anda em proporcao e o centro em linha reta no mapa', () => {
    const mid = frameBetween(from, to, view, 0.5)
    expect(mid.scale).toBeCloseTo(Math.sqrt(from.scale * to.scale), 5)
    const [ax, ay] = center(from)
    const [bx, by] = center(to)
    const [mx, my] = center(mid)
    expect(mx).toBeCloseTo((ax + bx) / 2, 5)
    expect(my).toBeCloseTo((ay + by) / 2, 5)
  })

  it('duracao entre 450 e 900 ms, maior para caminhos maiores', () => {
    const near = frameDuration(to, { ...to, x: to.x - 10 }, view)
    const far = frameDuration(from, to, view)
    expect(near).toBeGreaterThanOrEqual(450)
    expect(far).toBeLessThanOrEqual(900)
    expect(far).toBeGreaterThan(near)
  })
})

describe('wrappedExtent', () => {
  const rect = (x0: number, y0: number, x1: number, y1: number) => Float32Array.from([x0, y0, x1, y0, x1, y1, x0, y1])

  it('pais no meio: a propria caixa', () => {
    expect(wrappedExtent([rect(10, 0, 40, 5)], 100)).toEqual([10, 40])
  })

  it('pais partido pela emenda sai inteiro, numa faixa so', () => {
    // 90..100 e 0..8: na verdade e um pais so, de 90 a 108.
    expect(wrappedExtent([rect(90, 0, 100, 5), rect(0, 0, 8, 5)], 100)).toEqual([90, 108])
  })

  it('pais com colonia longe: o menor arco que cobre tudo', () => {
    // 20..30 e 60..70: o maior vao e de 70 ate 120 (50), entao a faixa e 20..70.
    expect(wrappedExtent([rect(20, 0, 30, 5), rect(60, 0, 70, 5)], 100)).toEqual([20, 70])
  })

  it('frameFor usa a faixa no lugar da caixa', () => {
    const t: FrameTarget = {
      bbox: { x0: 0, y0: 100, x1: 4095, y1: 199 },
      anchor: [4000, 150],
      span: 50,
      area: 5000,
      extent: [3900, 4300],
    }
    const f = frameFor(t, 4096, view, 0.1, 10)
    expect((view.w / 2 - f.x) / f.scale).toBeCloseTo(4100, 5)
    expect(f.scale).toBeCloseTo(600 / 400, 5)
  })
})
