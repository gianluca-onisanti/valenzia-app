/**
 * As contas de uma lua em volta do planeta, para o mundo ficar verossimil:
 * quanto dura a volta (o mes), a que distancia a lua se desfaria (limite de
 * Roche), em quanto tempo a mare a trava mostrando sempre a mesma face, e
 * como cada um aparece no ceu do outro.
 *
 * O app nao guarda massa: ela sai do raio e de uma densidade suposta pelo
 * tamanho (ver densityFor). As formulas sao as de livro -- Kepler, Roche e a
 * escala de tempo do travamento de Gladman et al. (1996) --, boas para
 * ordem de grandeza, nao para navegar.
 */

const G = 6.674e-11
const HOUR = 3600

/** Rigidez de rocha (N/m2), a da formula do travamento. Gelo: ~4e9. */
const ROCK_RIGIDITY = 3e10
/** Idade suposta do sistema, em anos (a do Sistema Solar). */
export const SYSTEM_AGE_YEARS = 4.5e9

/** A Lua vista da Terra: o tamanho de referencia no ceu, em graus. */
export const MOON_FROM_EARTH_DEG = 0.52
/** A mare que a Lua faz na Terra: massa / distancia^3 (kg/m3). */
const MOON_TIDE = 7.342e22 / Math.pow(3.844e8, 3)

/** Dia de um planeta sem dia escolhido, em horas. */
export const DEFAULT_DAY_HOURS = 24

/**
 * Densidade suposta, em g/cm3, so pelo tamanho: gigante gasoso (Jupiter,
 * 1,3), planeta rochoso (Terra, 5,5; Marte, 3,9 -- aqui no meio) e lua
 * rochosa (a Lua, 3,3; Io, 3,5).
 */
export function densityFor(radiusKm: number): number {
  if (radiusKm >= 20000) return 1.3
  if (radiusKm >= 2500) return 5
  return 3.3
}

export function massKg(radiusKm: number, density = densityFor(radiusKm)): number {
  const r = radiusKm * 1000
  return (4 / 3) * Math.PI * r * r * r * density * 1000
}

/** Quanto dura uma volta da lua em torno do planeta (o mes), em horas. */
export function orbitalPeriodHours(planetKg: number, moonKg: number, orbitKm: number): number {
  const a = orbitKm * 1000
  return (2 * Math.PI * Math.sqrt((a * a * a) / (G * (planetKg + moonKg)))) / HOUR
}

/** A distancia (km) em que a volta dura `hours`: o inverso de orbitalPeriodHours. */
export function orbitForPeriodKm(planetKg: number, moonKg: number, hours: number): number {
  const t = hours * HOUR
  return Math.cbrt((G * (planetKg + moonKg) * t * t) / (4 * Math.PI * Math.PI)) / 1000
}

/**
 * Limite de Roche, em km do centro do planeta: mais perto que isso a mare
 * rasga a lua (e ela vira anel). Lua fluida (o caso pessimista, 2,44) e
 * rigida (1,26): entre os dois, depende de quao coesa ela e.
 */
export function rocheKm(planetRadiusKm: number, planetDensity: number, moonDensity: number) {
  const k = Math.cbrt(planetDensity / moonDensity)
  return { fluid: 2.44 * planetRadiusKm * k, rigid: 1.26 * planetRadiusKm * k }
}

/**
 * Em quantos anos a mare do planeta trava a lua (Gladman et al. 1996, com
 * rigidez de rocha e um giro inicial de ~12 h). Cresce com a distancia a
 * sexta potencia: duas vezes mais longe, 64 vezes mais tempo.
 */
export function tidalLockYears(orbitKm: number, moonRadiusKm: number, moonKg: number, planetKg: number): number {
  const a = orbitKm * 1000
  const r = moonRadiusKm * 1000
  // A formula ja sai em anos com tudo em unidades SI.
  return ((6 * Math.pow(a, 6) * r * ROCK_RIGIDITY) / (moonKg * planetKg * planetKg)) * 1e10
}

/** A distancia (km) a partir da qual a lua leva `years` para travar. */
export function lockFreeOrbitKm(moonRadiusKm: number, moonKg: number, planetKg: number, years: number): number {
  const r = moonRadiusKm * 1000
  const a6 = (years * moonKg * planetKg * planetKg) / (6 * r * ROCK_RIGIDITY * 1e10)
  return Math.pow(a6, 1 / 6) / 1000
}

/** A mare que a lua faz no planeta, em vezes a da Lua na Terra. */
export function tideVsMoon(moonKg: number, orbitKm: number): number {
  const a = orbitKm * 1000
  return moonKg / (a * a * a) / MOON_TIDE
}

/** Tamanho no ceu (diametro aparente, em graus) de um corpo de raio r a distancia d. */
export function angularSizeDeg(radiusKm: number, distanceKm: number): number {
  return (2 * Math.atan(radiusKm / Math.max(distanceKm, radiusKm * 1.0001)) * 180) / Math.PI
}

/** Tudo que a ficha da lua mostra, de uma vez. */
export interface MoonReport {
  planetKg: number
  moonKg: number
  planetDensity: number
  moonDensity: number
  /** O mes, em horas. */
  periodHours: number
  roche: { fluid: number; rigid: number }
  /** Mais perto que o limite fluido: a lua se desfaria. */
  insideRoche: boolean
  lockYears: number
  /** Ja estaria travada, na idade do sistema. */
  locked: boolean
  /** A partir de que distancia ela ainda giraria livre hoje. */
  lockFreeKm: number
  tide: number
  moonInSkyDeg: number
  planetInSkyDeg: number
}

export function moonReport(planetRadiusKm: number, moonRadiusKm: number, orbitKm: number): MoonReport {
  const planetDensity = densityFor(planetRadiusKm)
  const moonDensity = densityFor(moonRadiusKm)
  const planetKg = massKg(planetRadiusKm, planetDensity)
  const moonKg = massKg(moonRadiusKm, moonDensity)
  const roche = rocheKm(planetRadiusKm, planetDensity, moonDensity)
  const lockYears = tidalLockYears(orbitKm, moonRadiusKm, moonKg, planetKg)
  return {
    planetKg,
    moonKg,
    planetDensity,
    moonDensity,
    periodHours: orbitalPeriodHours(planetKg, moonKg, orbitKm),
    roche,
    insideRoche: orbitKm < roche.fluid,
    lockYears,
    locked: lockYears < SYSTEM_AGE_YEARS,
    lockFreeKm: lockFreeOrbitKm(moonRadiusKm, moonKg, planetKg, SYSTEM_AGE_YEARS),
    tide: tideVsMoon(moonKg, orbitKm),
    moonInSkyDeg: angularSizeDeg(moonRadiusKm, orbitKm - planetRadiusKm),
    planetInSkyDeg: angularSizeDeg(planetRadiusKm, orbitKm - moonRadiusKm),
  }
}

/**
 * Quanto dura o dia de um corpo, em horas, para o globo: o escolhido; num
 * planeta sem escolha, 24 h; numa lua travada, o mes dela (se a distancia
 * for conhecida); senao, null.
 */
export function dayHours(
  body: { parentId: string | null; rotationHours: number | null; radiusKm: number; orbitKm: number | null },
  planet?: { radiusKm: number } | null,
): number | null {
  if (body.rotationHours) return body.rotationHours
  if (!body.parentId) return DEFAULT_DAY_HOURS
  if (planet && body.orbitKm) {
    return orbitalPeriodHours(massKg(planet.radiusKm), massKg(body.radiusKm), body.orbitKm)
  }
  return null
}

/**
 * A ordem das luas de um planeta: da mais perto para a mais longe. As que
 * ainda nao tem distancia vem depois, pelo nome.
 */
export function compareMoons(
  a: { name: string; orbitKm: number | null },
  b: { name: string; orbitKm: number | null },
): number {
  if (a.orbitKm != null && b.orbitKm != null && a.orbitKm !== b.orbitKm) return a.orbitKm - b.orbitKm
  if (a.orbitKm != null && b.orbitKm == null) return -1
  if (a.orbitKm == null && b.orbitKm != null) return 1
  return a.name.localeCompare(b.name, 'pt-BR')
}

const HOURS_FMT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })

/** Duracao legivel: "18,9 h", "27,3 dias", "1,6 anos". */
export function formatHours(hours: number): string {
  if (hours < 48) return HOURS_FMT.format(hours) + ' h'
  const days = hours / 24
  if (days < 730) return HOURS_FMT.format(days) + ' dias'
  return HOURS_FMT.format(days / 365.25) + ' anos'
}
