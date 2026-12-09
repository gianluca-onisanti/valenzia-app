/**
 * Sombra das encostas, de quatro luzes (noroeste mais forte): o relevo
 * aparece sem que um lado do mapa fique todo escuro. A altura e exagerada --
 * um pixel tem quilometros, e a encosta real seria quase plana na tela.
 */
import { ELEVATION_OFFSET } from '@valenzia/shared'

/** Metros de altura por metro de chao, no sombreado. */
export function zScaleFor(kmPerPixel: number): number {
  return 24 / (kmPerPixel * 1000)
}

/** A luz no pixel (x, y): ~0,7 no plano, de 0 (encosta contra a luz) a ~1,4. */
export function shadeAt(elev: Uint16Array, W: number, H: number, x: number, y: number, zScale: number): number {
  const i = y * W + x
  const l = elev[y * W + (x > 0 ? x - 1 : W - 1)]
  const r = elev[y * W + (x < W - 1 ? x + 1 : 0)]
  const u = y > 0 ? elev[i - W] : elev[i]
  const d = y < H - 1 ? elev[i + W] : elev[i]
  const dx = ((r - l) * zScale) / 2
  const dy = ((d - u) * zScale) / 2
  const len = Math.sqrt(dx * dx + dy * dy + 1)
  const nx = -dx / len
  const ny = -dy / len
  const nz = 1 / len
  // luzes: NO (forte), O, N, NE (fracas)
  const s =
    0.55 * Math.max(0, -0.5 * nx - 0.5 * ny + 0.707 * nz) +
    0.15 * Math.max(0, -0.707 * nx + 0.707 * nz) +
    0.15 * Math.max(0, -0.707 * ny + 0.707 * nz) +
    0.15 * Math.max(0, 0.5 * nx - 0.5 * ny + 0.707 * nz)
  return s / 0.707
}

/** Quanto vale 1 no mapa de sombra guardado em bytes. */
export const SHADE_ONE = 170

/**
 * A sombra do mapa inteiro, em bytes (SHADE_ONE = luz de plano). O fundo do
 * mar tem um quarto do exagero: senao as fossas viram crateras pretas.
 */
export function shadeMap(elev: Uint16Array, W: number, H: number, kmPerPixel: number): Uint8Array {
  const z = zScaleFor(kmPerPixel)
  const out = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      const s = shadeAt(elev, W, H, x, y, elev[i] < ELEVATION_OFFSET ? z * 0.25 : z)
      out[i] = Math.min(255, Math.round(s * SHADE_ONE))
    }
  }
  return out
}
