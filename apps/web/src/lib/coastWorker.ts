/**
 * A costa tracada fora da tela: o contorno de tudo que e solido no mapa
 * inteiro leva ~250 ms, e na linha principal isso travava o pincel no fim de
 * cada pincelada de terreno. Recebe uma copia do terreno e devolve os aneis.
 */
import { traceCoast } from './trace'

export interface CoastRequest {
  id: number
  terrain: Uint16Array
  phaseBit: Uint8Array
  solid: number
  width: number
  height: number
}

export interface CoastReply {
  id: number
  loops: Float32Array[]
}

/** A mascara do solido e o contorno dela (tambem usado sem worker). */
export function coastLoops(req: Omit<CoastRequest, 'id'>): Float32Array[] {
  const { terrain, phaseBit, solid, width, height } = req
  const mask = new Uint8Array(terrain.length)
  let any = false
  for (let i = 0; i < mask.length; i++) {
    if (phaseBit[terrain[i]] === solid) {
      mask[i] = 1
      any = true
    }
  }
  return any ? traceCoast(mask, width, height) : []
}

// So escuta quando roda como worker (nao quando importado pelo MapView).
if (typeof window === 'undefined' && typeof self !== 'undefined') {
  self.onmessage = (event: MessageEvent<CoastRequest>) => {
    const loops = coastLoops(event.data)
    const reply: CoastReply = { id: event.data.id, loops }
    ;(self as unknown as Worker).postMessage(
      reply,
      loops.map((l) => l.buffer as ArrayBuffer),
    )
  }
}
