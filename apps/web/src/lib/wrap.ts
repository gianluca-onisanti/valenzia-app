/**
 * O mapa da a volta: a borda direita encosta na esquerda, como no planeta.
 * Na tela ele se repete de lado (um carrossel), entao uma coordenada x pode
 * cair em qualquer copia; aqui ela volta para o mapa de verdade.
 */

/** x dentro de [0, width). */
export function wrapX(x: number, width: number): number {
  const r = x % width
  // + 0: nada de -0. E um negativo minusculo somado a width arredonda para
  // width, que ja e fora do mapa.
  const v = r < 0 ? r + width : r + 0
  return v >= width ? 0 : v
}

/**
 * Deslocamentos (multiplos de `width`) que trazem o trecho [x0, x1] para
 * dentro do mapa. Um trecho todo numa copia da um so; um que cruza a emenda
 * da dois -- e a tinta entra dos dois lados.
 */
export function wrapOffsets(x0: number, x1: number, width: number): number[] {
  const out: number[] = []
  for (let k = Math.floor(x0 / width); k <= Math.floor(x1 / width); k++) out.push(k === 0 ? 0 : -k * width)
  return out
}

/** As copias do mapa (0 = a original) que aparecem numa tela de `screenW`. */
export function visibleCopies(originX: number, span: number, screenW: number): number[] {
  if (span <= 0) return [0]
  const out: number[] = []
  for (let k = Math.floor(-originX / span); k <= Math.floor((screenW - originX) / span); k++) out.push(k)
  return out
}

/** A copia de `x` mais perto de `near`: para a vista nao atravessar o mundo. */
export function nearestCopy(x: number, near: number, width: number): number {
  return x + Math.round((near - x) / width) * width
}
