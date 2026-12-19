import { useEffect, useState } from 'react'
import {
  EARTH_RADIUS_KM,
  earthRatio,
  formatKm,
  formatKmExact,
  formatKm2,
  sphereAreaKm2,
  type BodyTreeNode,
} from '@valenzia/shared'

const NUM = new Intl.NumberFormat('pt-BR')

export interface BodyFieldValues {
  name: string
  description: string
  /**
   * Guardado como raio (e com ele que saem area, massa e orbita), mas o
   * campo mostra e recebe o diametro.
   */
  radiusKm: number
  parentId: string | null
}

/**
 * Os campos de um corpo celeste, iguais na criacao e na edicao: nome,
 * descricao, tamanho e o planeta que ele orbita. Escolher um planeta para
 * orbitar e o que faz do corpo uma lua.
 */
export function BodyFields({
  value,
  onChange,
  planets,
  selfId,
  hasMoons,
}: {
  value: BodyFieldValues
  onChange: (next: BodyFieldValues) => void
  /** Os candidatos a pai: so planetas (lua nao tem lua). */
  planets: BodyTreeNode[]
  /** O proprio corpo, que nao pode orbitar a si mesmo. */
  selfId?: string
  /** Um planeta com luas nao pode virar lua. */
  hasMoons?: boolean
}) {
  const set = (patch: Partial<BodyFieldValues>) => onChange({ ...value, ...patch })
  const candidates = planets.filter((p) => p.id !== selfId)
  const ratio = earthRatio(value.radiusKm || 0)
  // O texto do campo fica a parte: "0", "0," ou "12742," sao passos validos
  // da digitacao, que o numero sozinho perderia.
  const [diameterText, setDiameterText] = useState(value.radiusKm ? String(value.radiusKm * 2) : '')
  useEffect(() => {
    setDiameterText((t) => (Number(t) / 2 === value.radiusKm ? t : value.radiusKm ? String(value.radiusKm * 2) : ''))
  }, [value.radiusKm])

  return (
    <div className="form-grid">
      <label className="form-field">
        <span>Nome</span>
        <input
          value={value.name}
          maxLength={120}
          onChange={(e) => set({ name: e.target.value })}
          placeholder="Valenzia"
          required
        />
      </label>

      <label className="form-field">
        <span>Diâmetro (km)</span>
        <input
          type="number"
          min={0.001}
          step="any"
          inputMode="decimal"
          value={diameterText}
          onChange={(e) => {
            setDiameterText(e.target.value)
            set({ radiusKm: Number(e.target.value) / 2 })
          }}
          required
        />
        <small className="muted">
          {value.radiusKm > 0
            ? 'Raio ' + formatKmExact(value.radiusKm) + ' · superfície ' +
              formatKm2(sphereAreaKm2(value.radiusKm)) + ' · ' +
              ratio.toFixed(2).replace('.', ',') + 'x a Terra'
            : 'A Terra tem ' + formatKm(EARTH_RADIUS_KM * 2) + ' de diâmetro'}
        </small>
        <div className="chips">
          {[
            { name: 'Lua', km: 1737 },
            { name: 'Marte', km: 3390 },
            { name: 'Terra', km: EARTH_RADIUS_KM },
            { name: 'Júpiter', km: 69911 },
          ].map((p) => (
            <button key={p.km} type="button" className="chip" onClick={() => set({ radiusKm: p.km })}>
              {p.name} ({NUM.format(p.km * 2)})
            </button>
          ))}
        </div>
      </label>

      <label className="form-field">
        <span>Órbita</span>
        <select
          value={value.parentId ?? ''}
          disabled={hasMoons}
          onChange={(e) => set({ parentId: e.target.value || null })}
        >
          <option value="">Nada: é um planeta</option>
          {candidates.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} (vira lua dele)
            </option>
          ))}
        </select>
        {hasMoons && (
          <small className="muted">
            Este planeta tem luas. Para que ele orbite outro, desvincule as luas
            primeiro.
          </small>
        )}
      </label>

      <label className="form-field form-field--wide">
        <span>Descrição</span>
        <textarea
          rows={3}
          value={value.description}
          onChange={(e) => set({ description: e.target.value })}
          placeholder="Clima, história, quem vive lá..."
        />
      </label>
    </div>
  )
}
