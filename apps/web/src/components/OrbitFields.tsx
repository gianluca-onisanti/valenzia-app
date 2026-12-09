import {
  DEFAULT_DAY_HOURS,
  MOON_FROM_EARTH_DEG,
  SYSTEM_AGE_YEARS,
  formatHours,
  formatKm,
  moonReport,
  orbitForPeriodKm,
} from '@valenzia/shared'

const NUM = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })
const NUM2 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 })

/** "6 anos", "12 mil anos", "3,4 milhoes de anos". */
function formatYears(years: number): string {
  if (years < 1) {
    const days = years * 365.25
    return days < 1 ? 'menos de um dia' : NUM.format(days) + ' dias'
  }
  if (years < 1e3) return NUM.format(years) + (years < 2 ? ' ano' : ' anos')
  if (years < 1e6) return NUM.format(years / 1e3) + ' mil anos'
  if (years < 1e9) return NUM.format(years / 1e6) + ' milhões de anos'
  if (years < 1e12) return NUM.format(years / 1e9) + ' bilhões de anos'
  return 'trilhões de anos'
}

const DAY_PRESETS = [
  { label: 'Terra', hours: 24 },
  { label: 'Marte', hours: 24.6 },
  { label: 'Júpiter', hours: 9.9 },
  { label: 'Vênus', hours: 5832 },
]

/** Distancia minima e maxima do controle deslizante, em raios do planeta. */
const SLIDER_MIN_RADII = 1.2
const SLIDER_MAX_RADII = 250

/**
 * Quanto dura o dia do corpo e, numa lua, a que distancia ela orbita -- com as
 * contas ao vivo: o mes, o limite de Roche, se a mare ja a travou, a mare que
 * ela faz e o tamanho de um no ceu do outro.
 */
export function OrbitFields({
  moonName,
  moonRadiusKm,
  planet,
  isMoon,
  rotationHours,
  onRotation,
  orbitKm,
  onOrbit,
}: {
  moonName: string
  moonRadiusKm: number
  /** O planeta da lua; null num planeta ou enquanto o atlas carrega. */
  planet: { name: string; radiusKm: number } | null
  isMoon: boolean
  rotationHours: number | null
  onRotation: (hours: number | null) => void
  orbitKm: number | null
  onOrbit: (km: number | null) => void
}) {
  const locked = isMoon && rotationHours === null
  const report =
    isMoon && planet && orbitKm && moonRadiusKm > 0 && planet.radiusKm > 0
      ? moonReport(planet.radiusKm, moonRadiusKm, orbitKm)
      : null

  const dayInput = (
    <>
      <div className="orbit-row">
        <input
          type="number"
          min={0.5}
          max={100000}
          step={0.1}
          aria-label="Duracao do dia, em horas"
          placeholder={isMoon ? '' : String(DEFAULT_DAY_HOURS)}
          value={rotationHours ?? ''}
          onChange={(e) => {
            const v = e.target.value
            onRotation(v === '' ? (isMoon ? 24 : null) : Number(v))
          }}
        />
        <span className="muted small">horas</span>
        {!isMoon && rotationHours !== null && (
          <button type="button" className="chip" onClick={() => onRotation(null)}>
            Padrão (24 h)
          </button>
        )}
      </div>
      <div className="chips">
        {DAY_PRESETS.map((p) => (
          <button key={p.label} type="button" className="chip" onClick={() => onRotation(p.hours)}>
            {p.label} ({NUM.format(p.hours)} h)
          </button>
        ))}
      </div>
    </>
  )

  if (!isMoon) {
    const hours = rotationHours ?? DEFAULT_DAY_HOURS
    return (
      <section className="form-field form-field--wide orbit-fields">
        <span>Rotação</span>
        <p className="muted small">
          Um giro completo em {formatHours(hours)}
          {hours >= 48 ? ' (' + NUM.format(hours) + ' h)' : ''}. O globo gira nessa proporção: um
          dia de 24 h dá uma volta a cada ~16 segundos.
        </p>
        {dayInput}
      </section>
    )
  }

  // Limites do controle deslizante, em escala logaritmica.
  const planetR = planet?.radiusKm ?? 6000
  const minKm = Math.max(100, planetR * SLIDER_MIN_RADII)
  const maxKm = Math.min(100_000_000, planetR * SLIDER_MAX_RADII)
  const sliderValue = Math.log10(Math.min(maxKm, Math.max(minKm, orbitKm ?? planetR * 8)))
  const touching = planet && orbitKm !== null && orbitKm <= planet.radiusKm + moonRadiusKm

  return (
    <section className="form-field form-field--wide orbit-fields">
      <span>Rotação e órbita</span>

      <div className="form-field">
        <span className="small">Distância do centro de {planet?.name ?? 'seu planeta'}</span>
        <div className="orbit-row">
          <input
            type="number"
            min={100}
            max={100_000_000}
            step={100}
            aria-label="Distancia ao planeta, em km"
            placeholder="automática"
            value={orbitKm ?? ''}
            onChange={(e) => onOrbit(e.target.value === '' ? null : Number(e.target.value))}
          />
          <span className="muted small">km</span>
          {orbitKm !== null && planet && (
            <span className="muted small">= {NUM.format(orbitKm / (planet.radiusKm * 2))} diâmetros do planeta</span>
          )}
          {orbitKm !== null && (
            <button type="button" className="chip" onClick={() => onOrbit(null)}>
              Automática
            </button>
          )}
        </div>
        <input
          type="range"
          min={Math.log10(minKm)}
          max={Math.log10(maxKm)}
          step={0.001}
          aria-label="Distancia ao planeta"
          value={sliderValue}
          onChange={(e) => onOrbit(roundKm(Math.pow(10, Number(e.target.value))))}
        />
        {report && planet && (
          <div className="chips">
            <button
              type="button"
              className="chip"
              title="Logo fora do limite de Roche: a mais perto que a lua aguenta inteira"
              onClick={() => onOrbit(roundKm(report.roche.fluid * 1.05))}
            >
              Beirando Roche ({formatKm(roundKm(report.roche.fluid * 1.05))})
            </button>
            <button
              type="button"
              className="chip"
              title="A distancia em que uma volta (e o dia de uma lua travada) dura 24 h"
              onClick={() => onOrbit(roundKm(orbitForPeriodKm(report.planetKg, report.moonKg, 24)))}
            >
              Mês de 24 h
            </button>
            <button
              type="button"
              className="chip"
              title="A partir daqui a mare ainda nao a teria travado"
              onClick={() => onOrbit(roundKm(report.lockFreeKm))}
            >
              Longe da maré ({formatKm(roundKm(report.lockFreeKm))})
            </button>
          </div>
        )}
        {orbitKm === null && (
          <p className="muted small">
            Sem distância, o globo põe a lua numa órbita de enfeite, e as contas abaixo não
            aparecem.
          </p>
        )}
      </div>

      <div className="form-field">
        <span className="small">Giro da lua</span>
        <div className="segmented">
          <button
            type="button"
            className={locked ? 'active' : ''}
            onClick={() => onRotation(null)}
            title="Mostra sempre a mesma face ao planeta, como a Lua: o dia dela dura o mes"
          >
            Travada pela maré
          </button>
          <button
            type="button"
            className={locked ? '' : 'active'}
            onClick={() => onRotation(rotationHours ?? 24)}
            title="Gira por conta propria, com o dia que voce escolher"
          >
            Gira livre
          </button>
        </div>
        {!locked && dayInput}
      </div>

      {touching && <p className="orbit-warn">A essa distância {moonName} encostaria em {planet.name}.</p>}

      {report && planet && (
        <ul className="orbit-report">
          <li>
            <strong>Mês:</strong> uma volta em torno de {planet.name} leva {formatHours(report.periodHours)}.
          </li>
          {locked ? (
            <li>
              <strong>Dia:</strong> travada, {moonName} mostra sempre a mesma face a {planet.name}; o dia
              e a noite, em relação ao sol, duram o mês: {formatHours(report.periodHours)}.
              {!report.locked && (
                <span className="orbit-warn">
                  {' '}
                  A essa distância, porém, a maré levaria {formatYears(report.lockYears)} para travá-la,
                  mais que a idade suposta do sistema ({formatYears(SYSTEM_AGE_YEARS)}): o natural seria
                  ela ainda girar livre.
                </span>
              )}
            </li>
          ) : (
            <li className={report.locked ? 'orbit-warn' : ''}>
              <strong>Dia:</strong> gira livre, um dia de {formatHours(rotationHours ?? 24)}.{' '}
              {report.locked
                ? 'Mas a essa distância a maré a travaria em ' +
                  formatYears(report.lockYears) +
                  ' (o sistema tem ' +
                  formatYears(SYSTEM_AGE_YEARS) +
                  '). Para girar livre de verdade, ela teria de estar a mais de ' +
                  formatKm(roundKm(report.lockFreeKm)) +
                  ', a não ser que seja jovem ou tenha levado um impacto recente.'
                : 'A maré levaria ' + formatYears(report.lockYears) + ' para travá-la: dá para girar livre.'}
            </li>
          )}
          <li className={orbitKm! < report.roche.fluid ? 'orbit-warn' : ''}>
            <strong>Roche:</strong>{' '}
            {orbitKm! < report.roche.rigid
              ? 'dentro do limite (' + formatKm(roundKm(report.roche.rigid)) + '): a maré a rasgaria e ela viraria anel.'
              : orbitKm! < report.roche.fluid
                ? 'entre o limite de uma lua rígida (' +
                  formatKm(roundKm(report.roche.rigid)) +
                  ') e o de uma fluida (' +
                  formatKm(roundKm(report.roche.fluid)) +
                  '): só uma lua de rocha bem coesa resiste, e deformada.'
                : 'fora do limite (' + formatKm(roundKm(report.roche.fluid)) + '): a lua aguenta a maré inteira.'}
          </li>
          <li>
            <strong>Maré:</strong> em {planet.name}, {NUM2.format(report.tide)}x a que a Lua faz na Terra.
          </li>
          <li>
            <strong>No céu:</strong> vista de {planet.name}, {moonName} mede {NUM2.format(report.moonInSkyDeg)}° (
            {NUM.format(report.moonInSkyDeg / MOON_FROM_EARTH_DEG)}x a Lua cheia); vista de {moonName},{' '}
            {planet.name} mede {NUM.format(report.planetInSkyDeg)}° (
            {NUM.format(report.planetInSkyDeg / MOON_FROM_EARTH_DEG)}x).
          </li>
          <li className="muted">
            Massas tiradas do diâmetro, com densidade suposta de {NUM.format(report.planetDensity)} g/cm³ para{' '}
            {planet.name} e {NUM.format(report.moonDensity)} para {moonName}. Contas de ordem de grandeza.
          </li>
        </ul>
      )}
    </section>
  )
}

/** Arredonda para 2-3 algarismos: 43.127 km vira 43.100 km. */
function roundKm(km: number): number {
  const step = Math.pow(10, Math.max(0, Math.floor(Math.log10(km)) - 2))
  return Math.round(km / step) * step
}
