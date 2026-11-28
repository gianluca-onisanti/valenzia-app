import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Campos que respondem na hora mas so avisam o mapa quando a mao para.
 *
 * Um seletor de cor (ou um slider) dispara dezenas de eventos por segundo
 * enquanto se arrasta, e cada mudanca de cor de pais ou de material repinta
 * o mapa inteiro -- milhoes de pixels. Aplicado a cada evento, o seletor
 * trava. Aqui o valor mostrado e local, e a mudanca so segue para o mapa
 * depois de uma pausa curta, ao soltar, ao fechar o seletor ou ao sair do
 * campo.
 */

const PAUSE_MS = 160

function useDeferred<T>(value: T, onCommit: (next: T) => void) {
  const [local, setLocal] = useState(value)
  const timer = useRef<number | null>(null)
  const latest = useRef(value)
  const commitRef = useRef(onCommit)
  commitRef.current = onCommit

  // Valor novo vindo de fora (desfazer, outra ficha): acompanha, se nada
  // estiver esperando para ser aplicado.
  useEffect(() => {
    if (timer.current === null) {
      latest.current = value
      setLocal(value)
    }
  }, [value])

  const flush = useCallback(() => {
    if (timer.current === null) return
    window.clearTimeout(timer.current)
    timer.current = null
    commitRef.current(latest.current)
  }, [])

  const change = useCallback((next: T) => {
    latest.current = next
    setLocal(next)
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      timer.current = null
      commitRef.current(latest.current)
    }, PAUSE_MS)
  }, [])

  // Sair da tela com algo pendente: aplica, nao perde.
  useEffect(() => flush, [flush])

  return { local, change, flush }
}

/** <input type="color"> que nao trava o editor. */
export function ColorInput({
  value,
  onChange,
  title,
}: {
  value: string
  onChange: (color: string) => void
  title?: string
}) {
  const { local, change, flush } = useDeferred(value, onChange)
  const ref = useRef<HTMLInputElement>(null)
  // O 'change' nativo vem quando o seletor fecha: aplica na hora.
  useEffect(() => {
    const input = ref.current
    if (!input) return
    input.addEventListener('change', flush)
    return () => input.removeEventListener('change', flush)
  }, [flush])
  return (
    <input
      ref={ref}
      type="color"
      title={title}
      value={local}
      onChange={(e) => change(e.target.value)}
      onBlur={flush}
    />
  )
}

/** <input type="range"> que nao trava o editor. */
export function RangeInput({
  value,
  onChange,
  min,
  max,
  step,
  title,
}: {
  value: number
  onChange: (value: number) => void
  min: number
  max: number
  step: number
  title?: string
}) {
  const { local, change, flush } = useDeferred(value, onChange)
  return (
    <input
      type="range"
      title={title}
      min={min}
      max={max}
      step={step}
      value={local}
      onChange={(e) => change(Number(e.target.value))}
      onPointerUp={flush}
      onKeyUp={flush}
      onBlur={flush}
    />
  )
}
