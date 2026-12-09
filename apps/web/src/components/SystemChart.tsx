import {
  densityFor,
  formatHours,
  formatKm,
  massKg,
  orbitalPeriodHours,
  rocheKm,
  type BodySummary,
  type BodyTreeNode,
} from '@valenzia/shared'
import { useEffect, useRef, useState } from 'react'

/** O desenho cabe num quadro de 1000 x 640, com o planeta no meio. */
const W = 1000
const H = 640
/** Raio da maior orbita, no quadro: sobra lugar para os nomes. */
const REACH = 270
/** Menor raio de um corpo no quadro: menor que isso, nem se ve. */
const MIN_DOT = 3
const GOLDEN = 2.39996
/** Lua mais perto do planeta que isso (no quadro) fica sem nome: so o ponto. */
const LABEL_GAP = 22

/** Uma regua "redonda": 1, 2 ou 5 vezes uma potencia de 10, perto de `km`. */
function niceKm(km: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(km)))
  const f = km / p
  return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * p
}

/**
 * O sistema visto de cima, em escala: o planeta no meio, a orbita de cada lua
 * como um circulo do tamanho certo, cada corpo com o seu tamanho (ou um ponto,
 * se for pequeno demais para aparecer). Sem firula: so para ler as distancias.
 */
export function SystemChart({
  planet,
  focusId,
  onOpen,
  onClose,
}: {
  planet: BodyTreeNode
  focusId: string
  onOpen: (id: string) => void
  onClose: () => void
}) {
  const placed = planet.moons.filter((m): m is BodySummary & { orbitKm: number } => m.orbitKm != null)
  const loose = planet.moons.filter((m) => m.orbitKm == null)
  const farthest = Math.max(...placed.map((m) => m.orbitKm + m.radiusKm), planet.radiusKm * 1.5)
  /** Ate que distancia (km) o quadro mostra; null = o sistema inteiro. */
  const [fitKm, setFitKm] = useState<number | null>(null)
  const view = fitKm ?? farthest
  const scale = REACH / view
  const boxRef = useRef<HTMLDivElement>(null)

  // A roda aproxima o esquema, nao o globo de tras: ouvinte nativo, para
  // parar o evento antes do globo.
  const limits = useRef({ min: planet.radiusKm * 2, max: farthest * 1.5, farthest })
  limits.current = { min: planet.radiusKm * 2, max: farthest * 1.5, farthest }
  useEffect(() => {
    const node = boxRef.current
    if (!node) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const { min, max, farthest: all } = limits.current
      setFitKm((f) => Math.min(max, Math.max(min, (f ?? all) * Math.exp(event.deltaY * 0.0015))))
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [])
  const cx = W / 2
  const cy = H / 2
  const planetKg = massKg(planet.radiusKm)
  const roche = rocheKm(planet.radiusKm, densityFor(planet.radiusKm), densityFor(1000)).fluid
  const bar = niceKm(view / 3)

  return (
    <div ref={boxRef} className="system-chart" onPointerDown={(e) => e.stopPropagation()}>
      <header>
        <strong>Distâncias reais</strong>
        <span className="muted small">
          {planet.name} visto de cima, em escala. Corpos pequenos demais viram um ponto; a roda
          aproxima.
        </span>
        <button type="button" className="icon-button" title="Fechar" onClick={onClose}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      {placed.length > 1 && (
        <div className="chips">
          <span className="muted small">Enquadrar:</span>
          <button
            type="button"
            className={'chip' + (fitKm === null ? ' active' : '')}
            onClick={() => setFitKm(null)}
          >
            Tudo
          </button>
          {placed.map((m) => (
            <button
              key={m.id}
              type="button"
              className={'chip' + (fitKm === m.orbitKm * 1.15 ? ' active' : '')}
              onClick={() => setFitKm(m.orbitKm * 1.15)}
            >
              Até {m.name}
            </button>
          ))}
        </div>
      )}
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
        {roche * scale > MIN_DOT + 2 && (
          <g>
            <circle cx={cx} cy={cy} r={roche * scale} className="chart-roche" />
            <text x={cx} y={cy - roche * scale - 4} className="chart-note" textAnchor="middle">
              Roche
            </text>
          </g>
        )}
        {placed.map((m) => (
          <circle key={m.id} cx={cx} cy={cy} r={m.orbitKm * scale} className="chart-orbit" />
        ))}
        <g className={'chart-body' + (planet.id === focusId ? ' is-focus' : '')} onClick={() => onOpen(planet.id)}>
          <circle cx={cx} cy={cy} r={Math.max(MIN_DOT + 1, planet.radiusKm * scale)} className="chart-planet" />
          <text x={cx} y={cy + Math.max(MIN_DOT + 1, planet.radiusKm * scale) + 16} textAnchor="middle">
            {planet.name}
          </text>
        </g>
        {placed.map((m, k) => {
          const a = -Math.PI / 4 + k * GOLDEN
          const d = m.orbitKm * scale
          const x = cx + d * Math.cos(a)
          const y = cy + d * Math.sin(a)
          const r = Math.max(MIN_DOT, m.radiusKm * scale)
          const month = orbitalPeriodHours(planetKg, massKg(m.radiusKm), m.orbitKm)
          const right = x >= cx
          const named = d >= LABEL_GAP
          return (
            <g
              key={m.id}
              className={'chart-body' + (m.id === focusId ? ' is-focus' : '')}
              onClick={() => onOpen(m.id)}
            >
              <title>{'Ir para ' + m.name}</title>
              <circle cx={x} cy={y} r={Math.max(r, 12)} className="chart-hit" />
              <circle cx={x} cy={y} r={r} className="chart-moon" />
              {named && (
                <>
                  <text x={x + (right ? r + 6 : -r - 6)} y={y - 2} textAnchor={right ? 'start' : 'end'}>
                    {m.name}
                  </text>
                  <text
                    x={x + (right ? r + 6 : -r - 6)}
                    y={y + 13}
                    textAnchor={right ? 'start' : 'end'}
                    className="chart-note"
                  >
                    {formatKm(m.orbitKm)} · mês {formatHours(month)}
                  </text>
                </>
              )}
            </g>
          )
        })}
        <g transform={`translate(40, ${H - 30})`}>
          <line x1={0} y1={0} x2={bar * scale} y2={0} className="chart-bar" />
          <line x1={0} y1={-4} x2={0} y2={4} className="chart-bar" />
          <line x1={bar * scale} y1={-4} x2={bar * scale} y2={4} className="chart-bar" />
          <text x={0} y={-10} className="chart-note">
            {formatKm(bar)}
          </text>
        </g>
      </svg>
      {loose.length > 0 && (
        <p className="muted small">
          Sem distância (fora do desenho): {loose.map((m) => m.name).join(', ')}. Escolha na engrenagem
          de cada lua.
        </p>
      )}
    </div>
  )
}
