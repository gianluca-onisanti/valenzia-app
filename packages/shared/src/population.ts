/**
 * A populacao de um pais. No banco e texto (a coluna sempre foi texto); no
 * app e numero inteiro, para ordenar e somar. A conversao fica aqui.
 */

/** "300000", "300.000", "300 000 hab." -> 300000. Sem digito, nada. */
export function parsePopulation(text: string | null | undefined): number | undefined {
  if (!text) return undefined
  const digits = text.replace(/\D/g, '')
  if (!digits) return undefined
  const n = Number(digits)
  return Number.isSafeInteger(n) ? n : undefined
}

const FULL = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 })
const SHORT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })

/** O numero inteiro, com pontos: "300.000". */
export function formatPopulationExact(n: number): string {
  return FULL.format(n)
}

/** Curto, para o canto da ficha: "300.000 hab.", "14,3 mi hab.", "1,2 bi hab.". */
export function formatPopulation(n: number): string {
  if (n >= 1e9) return SHORT.format(n / 1e9) + ' bi hab.'
  if (n >= 1e6) return SHORT.format(n / 1e6) + ' mi hab.'
  return FULL.format(n) + ' hab.'
}
