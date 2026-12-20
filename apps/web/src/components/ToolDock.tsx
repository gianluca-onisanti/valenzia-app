import { useEffect, useRef, useState } from 'react'
import type { CutMode, Tool } from '../types'
import { TOOLS, TOOL_BY_ID } from '../lib/tools'

interface ToolDockProps {
  tool: Tool
  onTool: (tool: Tool) => void
  brushSize: number
  onBrushSize: (size: number) => void
  /** Camada armada, se a protecao vale para ela (no terreno, nao). */
  protectLayer: 'territory' | 'biome' | 'region' | null
  protect: boolean
  onProtect: (on: boolean) => void
  /** Sobe um pouco: por cima do globo, para nao cobrir o rodape dele. */
  raised?: boolean
  cutMode: CutMode
  onCutMode: (mode: CutMode) => void
  /** O que o corte solta: territorios ou biomas. */
  cutTarget: 'territory' | 'biome' | 'relief' | 'region'
}

/** Ferramentas que pintam area: e nelas que a protecao faz diferenca. */
const PAINTING: Tool[] = ['lasso', 'brush', 'bucket', 'cut']

/** Raio do pincel; 0,5 e o traco de 1 px (abaixo de 1 vira um pixel so). */
export const BRUSH_MIN = 0.5
export const BRUSH_MAX = 160

/**
 * Seletor de ferramenta flutuante, no canto inferior esquerdo. O botao mostra
 * sempre a ferramenta em uso; clicar abre a lista para cima. Com o pincel, o
 * tamanho aparece logo acima.
 */
export function ToolDock({
  tool,
  onTool,
  brushSize,
  onBrushSize,
  protectLayer,
  protect,
  onProtect,
  raised = false,
  cutMode,
  onCutMode,
  cutTarget,
}: ToolDockProps) {
  const [open, setOpen] = useState(false)
  const dockRef = useRef<HTMLDivElement>(null)
  const current = TOOL_BY_ID.get(tool) ?? TOOLS[0]

  // Fecha ao clicar fora ou com Esc, como qualquer menu flutuante.
  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => {
      if (!dockRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className={'dock' + (raised ? ' dock--raised' : '')} ref={dockRef}>
      {open && (
        <div className="dock-menu" role="menu">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              role="menuitemradio"
              aria-checked={t.id === tool}
              className={t.id === tool ? 'active' : ''}
              title={t.hint}
              onClick={() => {
                onTool(t.id)
                setOpen(false)
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                {t.icon}
              </svg>
              <span className="dock-label">{t.label}</span>
              <kbd>{t.shortcut}</kbd>
            </button>
          ))}
        </div>
      )}

      {!open && protectLayer && PAINTING.includes(tool) && (
        <div
          className="dock-protect"
          role="radiogroup"
          aria-label="Ao passar por cima de vizinhos"
          title="Ao passar por cima de outro território (P alterna)"
        >
          <button
            role="radio"
            aria-checked={!protect}
            className={!protect ? 'active' : ''}
            onClick={() => onProtect(false)}
            title={
              protectLayer === 'territory'
                ? 'Pinta por cima de tudo: bom para criar um estado dentro de um país'
                : protectLayer === 'region'
                  ? 'Pinta por cima de outra região do mesmo nível'
                  : 'Pinta por cima de qualquer bioma'
            }
          >
            Sobrepor
          </button>
          <button
            role="radio"
            aria-checked={protect}
            className={protect ? 'active' : ''}
            onClick={() => onProtect(true)}
            title={
              protectLayer === 'territory'
                ? 'Só pinta onde não há país: a tinta para na fronteira do vizinho'
                : protectLayer === 'region'
                  ? 'Só pinta onde não há região deste nível: para na borda da vizinha'
                  : 'Só pinta onde não há bioma: a tinta para na borda do vizinho'
            }
          >
            Preservar
          </button>
          <kbd>P</kbd>
        </div>
      )}

      {!open && tool === 'cut' && (
        <div
          className="dock-protect"
          role="radiogroup"
          aria-label="Como cortar"
          title={
            'Corta ' +
            (cutTarget === 'biome'
              ? 'biomas'
              : cutTarget === 'relief'
                ? 'marcas de relevo (voltam a automático)'
                : cutTarget === 'region'
                  ? 'a região armada (o chão sai dela, os países ficam)'
                  : 'territórios (países, águas, zonas)') +
            ': o que for cortado vira área livre'
          }
        >
          <span className="small muted dock-cut-label">
            Cortar {cutTarget === 'biome' ? 'biomas' : cutTarget === 'relief' ? 'relevo' : cutTarget === 'region' ? 'regiões' : 'territorios'}
          </span>
          <button
            role="radio"
            aria-checked={cutMode === 'area'}
            className={cutMode === 'area' ? 'active' : ''}
            onClick={() => onCutMode('area')}
            title="Desenhe uma volta: o miolo vira área livre"
          >
            Área
          </button>
          <button
            role="radio"
            aria-checked={cutMode === 'line'}
            className={cutMode === 'line' ? 'active' : ''}
            onClick={() => onCutMode('line')}
            title="Risque: abre uma racha da largura do pincel ([ e ])"
          >
            Racha
          </button>
        </div>
      )}

      {!open && (tool === 'brush' || (tool === 'cut' && cutMode === 'line')) && (
        <label className="dock-size" title="Tamanho do pincel ([ e ])">
          <span className="small muted">{tool === 'cut' ? 'Racha' : 'Pincel'}</span>
          <input
            type="range"
            // A primeira posicao (0) e o traco fino de 1 px (raio 0,5).
            min={0}
            max={BRUSH_MAX}
            value={brushSize < 1 ? 0 : brushSize}
            onChange={(e) => onBrushSize(Math.max(BRUSH_MIN, Number(e.target.value)))}
          />
          <span className="small">{brushSize.toLocaleString('pt-BR')}px</span>
        </label>
      )}

      <button
        className={'dock-fab' + (open ? ' is-open' : '')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={'Ferramenta: ' + current.label}
        title={current.label + ' (' + current.shortcut + ') — clique para trocar'}
        onClick={() => setOpen((v) => !v)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {current.icon}
        </svg>
      </button>
    </div>
  )
}
