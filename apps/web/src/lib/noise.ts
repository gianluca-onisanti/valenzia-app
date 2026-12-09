/**
 * Ruido para o relevo: simplex 3D com semente (Stefan Gustavson, dominio
 * publico) e as somas de oitavas de sempre -- fbm, ridged (o multifractal de
 * Musgrave, que faz cristas de montanha) e billow (colinas arredondadas).
 *
 * O mapa e amostrado na esfera: o pixel (lat, lon) vira um ponto 3D, entao
 * nao ha emenda no carrossel nem esticamento nos polos, e o tamanho das
 * feicoes sai em km (ver SphereSampler).
 */

/** Gerador pseudoaleatorio pequeno e bom o bastante (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const GRAD3 = new Float32Array([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1,
  0, -1, -1,
])

const F3 = 1 / 3
const G3 = 1 / 6

export type Noise3 = (x: number, y: number, z: number) => number

/** Simplex 3D, de −1 a 1 (aprox.), com a tabela embaralhada pela semente. */
export function createNoise3(seed: number): Noise3 {
  const random = rng(seed)
  const p = new Uint8Array(256)
  for (let i = 0; i < 256; i++) p[i] = i
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const t = p[i]
    p[i] = p[j]
    p[j] = t
  }
  const perm = new Uint8Array(512)
  const permMod12 = new Uint8Array(512)
  for (let i = 0; i < 512; i++) {
    perm[i] = p[i & 255]
    permMod12[i] = perm[i] % 12
  }

  return (xin, yin, zin) => {
    let n0 = 0
    let n1 = 0
    let n2 = 0
    let n3 = 0
    const s = (xin + yin + zin) * F3
    const i = Math.floor(xin + s)
    const j = Math.floor(yin + s)
    const k = Math.floor(zin + s)
    const t = (i + j + k) * G3
    const x0 = xin - (i - t)
    const y0 = yin - (j - t)
    const z0 = zin - (k - t)
    let i1: number, j1: number, k1: number, i2: number, j2: number, k2: number
    if (x0 >= y0) {
      if (y0 >= z0) {
        i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0
      } else if (x0 >= z0) {
        i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1
      } else {
        i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1
      }
    } else if (y0 < z0) {
      i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1
    } else if (x0 < z0) {
      i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1
    } else {
      i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0
    }
    const x1 = x0 - i1 + G3
    const y1 = y0 - j1 + G3
    const z1 = z0 - k1 + G3
    const x2 = x0 - i2 + 2 * G3
    const y2 = y0 - j2 + 2 * G3
    const z2 = z0 - k2 + 2 * G3
    const x3 = x0 - 1 + 3 * G3
    const y3 = y0 - 1 + 3 * G3
    const z3 = z0 - 1 + 3 * G3
    const ii = i & 255
    const jj = j & 255
    const kk = k & 255
    let t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0
    if (t0 > 0) {
      const g = permMod12[ii + perm[jj + perm[kk]]] * 3
      t0 *= t0
      n0 = t0 * t0 * (GRAD3[g] * x0 + GRAD3[g + 1] * y0 + GRAD3[g + 2] * z0)
    }
    let t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1
    if (t1 > 0) {
      const g = permMod12[ii + i1 + perm[jj + j1 + perm[kk + k1]]] * 3
      t1 *= t1
      n1 = t1 * t1 * (GRAD3[g] * x1 + GRAD3[g + 1] * y1 + GRAD3[g + 2] * z1)
    }
    let t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2
    if (t2 > 0) {
      const g = permMod12[ii + i2 + perm[jj + j2 + perm[kk + k2]]] * 3
      t2 *= t2
      n2 = t2 * t2 * (GRAD3[g] * x2 + GRAD3[g + 1] * y2 + GRAD3[g + 2] * z2)
    }
    let t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3
    if (t3 > 0) {
      const g = permMod12[ii + 1 + perm[jj + 1 + perm[kk + 1]]] * 3
      t3 *= t3
      n3 = t3 * t3 * (GRAD3[g] * x3 + GRAD3[g + 1] * y3 + GRAD3[g + 2] * z3)
    }
    return 32 * (n0 + n1 + n2 + n3)
  }
}

/** Soma de oitavas, de −1 a 1 (aprox.). */
export function fbm(n: Noise3, x: number, y: number, z: number, octaves: number, gain = 0.5, lac = 2.03): number {
  let sum = 0
  let amp = 1
  let norm = 0
  let f = 1
  for (let o = 0; o < octaves; o++) {
    sum += amp * n(x * f, y * f, z * f)
    norm += amp
    amp *= gain
    f *= lac
  }
  return sum / norm
}

/**
 * Multifractal "ridged" (Musgrave): 1 − |ruido|, ao quadrado, com cada
 * oitava pesada pela anterior -- cristas finas e afiadas, vales largos. De 0
 * a 1 (aprox.).
 */
export function ridged(n: Noise3, x: number, y: number, z: number, octaves: number, gain = 0.5, lac = 2.07): number {
  let sum = 0
  let amp = 1
  let norm = 0
  let weight = 1
  let f = 1
  for (let o = 0; o < octaves; o++) {
    let v = 1 - Math.abs(n(x * f, y * f, z * f))
    v *= v
    v *= weight
    weight = Math.min(1, Math.max(0, v * 2))
    sum += v * amp
    norm += amp
    amp *= gain
    f *= lac
  }
  return sum / norm
}

/** Colinas: |ruido| somado, topos arredondados. De 0 a 1 (aprox.). */
export function billow(n: Noise3, x: number, y: number, z: number, octaves: number, gain = 0.5, lac = 2.01): number {
  let sum = 0
  let amp = 1
  let norm = 0
  let f = 1
  for (let o = 0; o < octaves; o++) {
    sum += amp * Math.abs(n(x * f, y * f, z * f))
    norm += amp
    amp *= gain
    f *= lac
  }
  return sum / norm
}

/**
 * Converte pixel em ponto da esfera, ja escalado em km: um ruido de
 * frequencia 1 sobre `point(x, y, featureKm)` tem feicoes de ~featureKm.
 */
export class SphereSampler {
  /** Por coluna: cos e sen da longitude. */
  readonly cosLon: Float64Array
  readonly sinLon: Float64Array
  /** Por linha: cos e sen da latitude. */
  readonly cosLat: Float64Array
  readonly sinLat: Float64Array

  constructor(
    readonly width: number,
    readonly height: number,
    readonly radiusKm: number,
  ) {
    this.cosLon = new Float64Array(width)
    this.sinLon = new Float64Array(width)
    this.cosLat = new Float64Array(height)
    this.sinLat = new Float64Array(height)
    for (let x = 0; x < width; x++) {
      const lon = ((x + 0.5) / width) * 2 * Math.PI - Math.PI
      this.cosLon[x] = Math.cos(lon)
      this.sinLon[x] = Math.sin(lon)
    }
    for (let y = 0; y < height; y++) {
      const lat = Math.PI / 2 - ((y + 0.5) / height) * Math.PI
      this.cosLat[y] = Math.cos(lat)
      this.sinLat[y] = Math.sin(lat)
    }
  }

  /** O ponto da esfera em unidades de `featureKm`, em `out` [x, y, z]. */
  point(x: number, y: number, featureKm: number, out: Float64Array): void {
    const k = this.radiusKm / featureKm
    const c = this.cosLat[y]
    out[0] = c * this.cosLon[x] * k
    out[1] = c * this.sinLon[x] * k
    out[2] = this.sinLat[y] * k
  }
}

export function smoothstep(a: number, b: number, v: number): number {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
