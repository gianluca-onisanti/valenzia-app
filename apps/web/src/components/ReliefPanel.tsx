import { RELIEF_CLASSES, RELIEF_INFO, type ReliefClass, type ReliefSettings } from '@valenzia/shared'
import { RELIEF_VIEWS, type ReliefView } from '../lib/reliefPaint'

/**
 * O painel do modo Relevo, no lugar da lista: o que marcar (classes de terra
 * e de mar), os botoes do gerador, as vistas e a sugestao de biomas.
 */
export interface ReliefPanelProps {
  settings: ReliefSettings
  onSettings: (patch: Partial<ReliefSettings>) => void
  /** Codigo da classe armada no pincel (0 = nenhuma). */
  armed: number
  erasing: boolean
  onArm: (code: number) => void
  view: ReliefView
  onView: (view: ReliefView) => void
  hasElevation: boolean
  hasClimate: boolean
  /** As marcas ou o terreno mudaram depois da ultima geracao. */
  stale: boolean
  /** Gerando: a etapa em andamento; null parado. */
  progress: string | null
  onGenerate: (reseed: boolean) => void
  /** O que Aplicar faria: quantas areas e de quantos tipos. */
  suggestion: { areas: number; types: number } | null
  onApplyBiomes: () => void
  /** Quantas areas automaticas ja existem (reaplicar troca so essas). */
  autoBiomes: number
}

const LAND = RELIEF_CLASSES.filter((c) => RELIEF_INFO[c].phase === 'solid')
const SEA = RELIEF_CLASSES.filter((c) => RELIEF_INFO[c].phase === 'liquid')

export function ReliefPanel(props: ReliefPanelProps) {
  const s = props.settings
  const busy = props.progress !== null
  const chip = (c: ReliefClass) => {
    const info = RELIEF_INFO[c]
    const active = props.armed === info.code && !props.erasing
    return (
      <button
        key={c}
        className={'chip relief-chip' + (active ? ' active' : '')}
        title={info.range + ' -- ' + info.hint}
        aria-pressed={active}
        onClick={() => props.onArm(active ? 0 : info.code)}
      >
        <span className="dot" style={{ background: info.color }} />
        {info.label}
      </button>
    )
  }

  return (
    <aside className="panel">
      <nav className="tabs">
        <button className="active">Relevo</button>
      </nav>
      <div className="panel-body relief-panel">
        <p className="muted small hint">
          Marque o que cada região é com o laço, o pincel ou o balde. O que ficar sem
          marca é decidido sozinho (planície na costa, subindo para o interior; mar
          raso na costa, fundo longe dela). Apagar (E) volta a marca para automático.
        </p>

        <h3 className="section-title">Terra</h3>
        <div className="chips">{LAND.map(chip)}</div>
        <h3 className="section-title">Mar</h3>
        <div className="chips">{SEA.map(chip)}</div>

        <h3 className="section-title">Gerar</h3>
        <div className="relief-actions">
          <button className="primary" disabled={busy} onClick={() => props.onGenerate(false)}>
            {busy ? props.progress : props.hasElevation ? 'Gerar de novo' : 'Gerar altitude e clima'}
          </button>
          <button
            className="chip"
            disabled={busy}
            title="Outra semente: o mesmo desenho, outro relevo"
            onClick={() => props.onGenerate(true)}
          >
            Sortear outro
          </button>
        </div>
        {props.stale && props.hasElevation && !busy && (
          <p className="small relief-stale">As marcas ou o terreno mudaram: gere de novo para atualizar.</p>
        )}

        <Slider
          label="Picos das cordilheiras"
          value={s.peak}
          min={2500}
          max={11000}
          step={100}
          format={(v) => v.toLocaleString('pt-BR') + ' m'}
          onChange={(peak) => props.onSettings({ peak })}
        />
        <Slider
          label="Relevo acidentado"
          value={s.roughness}
          min={0}
          max={1}
          step={0.05}
          format={(v) => Math.round(v * 100) + '%'}
          onChange={(roughness) => props.onSettings({ roughness })}
        />
        <Slider
          label="Altura dos continentes"
          value={s.continent}
          min={0.25}
          max={2.5}
          step={0.05}
          format={(v) => '×' + v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}
          onChange={(continent) => props.onSettings({ continent })}
        />
        <Slider
          label="Temperatura do planeta"
          value={s.temperature}
          min={-30}
          max={30}
          step={1}
          format={(v) => (v > 0 ? '+' : '') + v + ' °C'}
          onChange={(temperature) => props.onSettings({ temperature })}
        />
        <Slider
          label="Chuva do planeta"
          value={s.rain}
          min={0.25}
          max={2.5}
          step={0.05}
          format={(v) => '×' + v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}
          onChange={(rain) => props.onSettings({ rain })}
        />
        <label className="relief-check">
          <input type="checkbox" checked={s.erosion} onChange={(e) => props.onSettings({ erosion: e.target.checked })} />
          Erosao (vales mais naturais, um pouco mais lento)
        </label>

        <h3 className="section-title">Ver</h3>
        <div className="segmented relief-views" role="group" aria-label="O que ver">
          {RELIEF_VIEWS.map((v) => {
            const ok = v.needs === 'none' || (v.needs === 'elevation' ? props.hasElevation : props.hasClimate)
            return (
              <button
                key={v.id}
                className={props.view === v.id ? 'active' : ''}
                disabled={!ok}
                title={ok ? v.hint : 'Gere a altitude primeiro'}
                onClick={() => props.onView(v.id)}
              >
                {v.label}
              </button>
            )
          })}
        </div>

        <h3 className="section-title">Biomas sugeridos</h3>
        {props.suggestion ? (
          <>
            <p className="muted small hint">
              {props.suggestion.areas} áreas de {props.suggestion.types} tipos, pelo clima e pelo
              relevo. Aplicar pinta essas áreas como biomas automáticos -- os que você pintou a
              mão ficam como estão
              {props.autoBiomes > 0 ? ', e os ' + props.autoBiomes + ' automáticos de antes saem' : ''}.
              Ctrl+Z desfaz.
            </p>
            <button className="chip" disabled={busy} onClick={() => props.onView('biomas')}>
              Ver a prévia
            </button>{' '}
            <button className="chip active" disabled={busy} onClick={props.onApplyBiomes}>
              Aplicar biomas
            </button>
          </>
        ) : (
          <p className="muted small hint">Gere a altitude e o clima para ver a sugestão.</p>
        )}
      </div>
    </aside>
  )
}

function Slider(props: {
  label: string
  value: number
  min: number
  max: number
  step: number
  format: (v: number) => string
  onChange: (v: number) => void
}) {
  return (
    <label className="relief-slider">
      <span>
        {props.label} <strong>{props.format(props.value)}</strong>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </label>
  )
}
