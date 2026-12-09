/**
 * Aplicar a sugestao de biomas: cada mancha conexa de um tipo vira uma area
 * de bioma automatica ("Selva de Talvora"). Com a camada de territorio, a
 * mancha e cortada na fronteira: cada area fica num pais so, e o pais tem as
 * dele. Nunca mexe no que foi pintado a mao; as areas automaticas de antes
 * saem e dao lugar as novas. Tudo num journal so -- um Ctrl+Z desfaz.
 */
import { BIOMES, BIOME_TYPES, type BiomeArea } from '@valenzia/shared'
import { Journal } from './layers'
import { inventCore } from './hydro'

/** Pedaco que sobra entre biomas a mao menor que isso nao vira area. */
const MIN_PIECE = 24

export interface AppliedBiomes {
  /** A lista nova de areas (as a mao, intactas, e as automaticas novas). */
  biomes: BiomeArea[]
  added: BiomeArea[]
  removed: BiomeArea[]
  journal: Journal
}

/**
 * Pinta a sugestao em `biome` (no lugar), so onde nao ha bioma ou o bioma e
 * automatico. `newId` da o id de cada area nova.
 */
export function applySuggestion(
  biome: Uint16Array,
  suggestion: Uint8Array,
  W: number,
  H: number,
  current: BiomeArea[],
  newId: () => string,
  random: () => number = Math.random,
  /** Corta as manchas na fronteira (um pais por area). */
  territory?: Uint16Array,
): AppliedBiomes {
  const isAuto = new Uint8Array(65536)
  const removed: BiomeArea[] = []
  const kept: BiomeArea[] = []
  let maxSlot = 0
  for (const b of current) {
    if (b.auto) {
      isAuto[b.slot] = 1
      removed.push(b)
    } else {
      kept.push(b)
      maxSlot = Math.max(maxSlot, b.slot)
    }
  }
  const free = (i: number) => biome[i] === 0 || isAuto[biome[i]] === 1
  const owner = territory ?? new Uint16Array(W * H)
  /** Pedacos pequenos demais para virar area: vao para o vizinho do mesmo pais. */
  const leftover: number[] = []

  const target = new Uint16Array(W * H)
  const seen = new Uint8Array(W * H)
  const list = new Int32Array(W * H)
  const added: BiomeArea[] = []
  const taken = new Set(kept.map((b) => b.name.toLowerCase()))
  let slot = maxSlot
  for (let s = 0; s < suggestion.length; s++) {
    const v = suggestion[s]
    if (v === 0 || seen[s] || !free(s)) continue
    const t = owner[s]
    let head = 0
    let tail = 0
    list[tail++] = s
    seen[s] = 1
    while (head < tail) {
      const i = list[head++]
      const x = i % W
      const y = (i - x) / W
      for (let n = 0; n < 4; n++) {
        const j =
          n === 0
            ? y * W + (x === 0 ? W - 1 : x - 1)
            : n === 1
              ? y * W + (x === W - 1 ? 0 : x + 1)
              : n === 2
                ? y > 0
                  ? i - W
                  : -1
                : y < H - 1
                  ? i + W
                  : -1
        if (j < 0 || seen[j] || suggestion[j] !== v || owner[j] !== t || !free(j)) continue
        seen[j] = 1
        list[tail++] = j
      }
    }
    if (tail < MIN_PIECE || slot >= 65535) {
      for (let k = 0; k < tail; k++) leftover.push(list[k])
      continue
    }
    slot++
    const type = BIOME_TYPES[v - 1]
    let name = ''
    for (let k = 0; k < 40; k++) {
      name = BIOMES[type].label + ' de ' + inventCore(random)
      if (!taken.has(name.toLowerCase())) break
    }
    taken.add(name.toLowerCase())
    added.push({ id: newId(), slot, name, type, auto: true })
    for (let k = 0; k < tail; k++) target[list[k]] = slot
  }

  // Os pedacos que sobraram (o corte da fronteira faz alguns) pegam a area
  // vizinha do mesmo pais, de fora para dentro.
  let pending = leftover
  for (let round = 0; round < 64 && pending.length > 0; round++) {
    const still: number[] = []
    const got: [number, number][] = []
    for (const i of pending) {
      const x = i % W
      const y = (i - x) / W
      const near = [
        y * W + (x === 0 ? W - 1 : x - 1),
        y * W + (x === W - 1 ? 0 : x + 1),
        y > 0 ? i - W : -1,
        y < H - 1 ? i + W : -1,
      ]
      let pick = 0
      for (const j of near) {
        if (j >= 0 && target[j] !== 0 && owner[j] === owner[i]) {
          pick = target[j]
          break
        }
      }
      if (pick) got.push([i, pick])
      else still.push(i)
    }
    if (got.length === 0) break
    for (const [i, v] of got) target[i] = v
    pending = still
  }

  const journal = new Journal(1 << 16)
  for (let i = 0; i < biome.length; i++) {
    if (!free(i)) continue
    const next = target[i]
    if (biome[i] !== next) {
      journal.record(i, biome[i])
      biome[i] = next
    }
  }
  return { biomes: [...kept, ...added], added, removed, journal }
}

/** Quantas manchas e de quantos tipos a sugestao tem (para o painel). */
export function countRegions(
  suggestion: Uint8Array,
  W: number,
  H: number,
  /** Com a camada de territorio, conta como o Aplicar: cortando na fronteira. */
  territory?: Uint16Array,
): { areas: number; types: number } {
  const owner = territory ?? new Uint16Array(W * H)
  const seen = new Uint8Array(W * H)
  const list = new Int32Array(W * H)
  const types = new Set<number>()
  let areas = 0
  for (let s = 0; s < suggestion.length; s++) {
    const v = suggestion[s]
    if (v === 0 || seen[s]) continue
    const t = owner[s]
    let head = 0
    let tail = 0
    list[tail++] = s
    seen[s] = 1
    while (head < tail) {
      const i = list[head++]
      const x = i % W
      const y = (i - x) / W
      const l = y * W + (x === 0 ? W - 1 : x - 1)
      const r = y * W + (x === W - 1 ? 0 : x + 1)
      if (!seen[l] && suggestion[l] === v && owner[l] === t) {
        seen[l] = 1
        list[tail++] = l
      }
      if (!seen[r] && suggestion[r] === v && owner[r] === t) {
        seen[r] = 1
        list[tail++] = r
      }
      if (y > 0 && !seen[i - W] && suggestion[i - W] === v && owner[i - W] === t) {
        seen[i - W] = 1
        list[tail++] = i - W
      }
      if (y < H - 1 && !seen[i + W] && suggestion[i + W] === v && owner[i + W] === t) {
        seen[i + W] = 1
        list[tail++] = i + W
      }
    }
    if (tail >= MIN_PIECE) {
      areas++
      types.add(v)
    }
  }
  return { areas, types: types.size }
}
