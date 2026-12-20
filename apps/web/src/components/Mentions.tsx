import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { HYDRO_INFO, REGION_LEVELS, REGION_LEVEL_INFO, formatKm2, formatPopulation } from '@valenzia/shared'
import type { BiomeArea, Poi, Region, RegionLevel, Road, Selection, Territory, World } from '../types'
import type { SlotStats } from './MapView'
import { BIOMES } from '../lib/biomes'
import { POI_TYPES } from '../lib/poiTypes'
import { fold } from './ListFilters'

/*
 * Mencoes no texto da historia: "@[Nome](t:uuid)". O id prende a mencao ao
 * lugar -- renomear nao quebra, e a ficha mostra sempre o nome atual. O nome
 * gravado so serve se o lugar for apagado (aparece riscado).
 *   t = territorio (pais, agua, zona), b = area de bioma, p = ponto,
 *   r = regiao (continente, regiao, sub-regiao), e = estrada.
 */

export type MentionKind = 't' | 'b' | 'p' | 'r' | 'e'

const TOKEN = /@\[([^\]\n]{0,200})\]\(([tbpre]):([A-Za-z0-9_-]{1,64})\)/g

/** A cor das estradas no mapa (ver roads.ts), tambem a do link. */
export const ROAD_COLOR = '#a3241a'

export type Segment = string | { kind: MentionKind; id: string; label: string }

export function splitMentions(text: string): Segment[] {
  const out: Segment[] = []
  let last = 0
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) out.push(text.slice(last, m.index))
    out.push({ kind: m[2] as MentionKind, id: m[3], label: m[1] })
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

export function mentionToken(kind: MentionKind, id: string, label: string): string {
  return '@[' + label.replace(/[[\]\n]/g, ' ').trim() + '](' + kind + ':' + id + ')'
}

/** O que a ficha precisa para achar e descrever um lugar mencionado. */
export interface MentionEnv {
  world: World
  territoryStats: Map<number, SlotStats>
  biomeStats: Map<number, SlotStats>
  poiOwners: Map<string, number>
  biomeOverlap: () => Map<number, Map<number, number>>
  placeClimate?: ((x: number, y: number) => string | null) | null
  /** Area e caixa de cada regiao, por nivel. */
  regionStats?: Record<RegionLevel, Map<number, SlotStats>>
  /** O comprimento de uma estrada, em km. */
  roadKm?: (road: Road) => number
}

type Target = NonNullable<Selection>

interface Resolved {
  name: string
  color: string
  target: Target
  t?: Territory
  b?: BiomeArea
  p?: Poi
  r?: Region
  road?: Road
}

export function resolveMention(world: World, kind: MentionKind, id: string): Resolved | null {
  if (kind === 't') {
    const t = world.territories.find((x) => x.id === id)
    return t ? { name: t.name, color: t.color, target: { kind: 'territory', slot: t.slot }, t } : null
  }
  if (kind === 'b') {
    const b = world.biomes.find((x) => x.id === id)
    return b ? { name: b.name, color: BIOMES[b.type].color, target: { kind: 'biome', slot: b.slot }, b } : null
  }
  if (kind === 'r') {
    const r = (world.regions ?? []).find((x) => x.id === id)
    return r ? { name: r.name, color: r.color, target: { kind: 'region', level: r.level, slot: r.slot }, r } : null
  }
  if (kind === 'e') {
    const road = (world.roads ?? []).find((x) => x.id === id)
    return road ? { name: road.name, color: ROAD_COLOR, target: { kind: 'road', id: road.id }, road } : null
  }
  const p = world.pois.find((x) => x.id === id)
  return p ? { name: p.name, color: POI_TYPES[p.type].color, target: { kind: 'poi', id: p.id }, p } : null
}

/** O texto com as mencoes trocadas pelos nomes atuais (para previas). */
export function plainMentions(text: string, world: World): string {
  return splitMentions(text)
    .map((s) => (typeof s === 'string' ? s : (resolveMention(world, s.kind, s.id)?.name ?? s.label)))
    .join('')
}

/** Quem cita o lugar `id` no proprio texto: o "Mencionado em" da ficha. */
export function citing(world: World, id: string): { kind: MentionKind; id: string; name: string }[] {
  const out: { kind: MentionKind; id: string; name: string }[] = []
  const needle = ':' + id + ')'
  const check = (kind: MentionKind, item: { id: string; name: string; descricao?: string }) => {
    if (item.id === id || !item.descricao?.includes(needle)) return
    if (splitMentions(item.descricao).some((s) => typeof s !== 'string' && s.id === id))
      out.push({ kind, id: item.id, name: item.name })
  }
  for (const t of world.territories) check('t', t)
  for (const p of world.pois) check('p', p)
  for (const b of world.biomes) check('b', b)
  for (const r of world.regions ?? []) check('r', r)
  for (const road of world.roads ?? []) check('e', road)
  return out
}

/* ------------------------------------------------------------- opcoes */

export interface MentionOption {
  kind: MentionKind
  id: string
  name: string
  color: string
  hint?: string
}

export interface MentionGroup {
  label: string
  items: MentionOption[]
}

const TERRITORY_GROUP = { country: 'Países', sea: 'Águas', zone: 'Zonas' } as const

export function territoryOption(t: Territory): MentionOption {
  return {
    kind: 't',
    id: t.id,
    name: t.name,
    color: t.color,
    hint: t.kind === 'sea' && t.hydro ? HYDRO_INFO[t.hydro].label : t.kind === 'country' ? 'País' : undefined,
  }
}

export function biomeOption(b: BiomeArea): MentionOption {
  return { kind: 'b', id: b.id, name: b.name, color: BIOMES[b.type].color, hint: BIOMES[b.type].label }
}

export function poiOption(p: Poi): MentionOption {
  return { kind: 'p', id: p.id, name: p.name, color: POI_TYPES[p.type].color, hint: POI_TYPES[p.type].label }
}

export function regionOption(r: Region): MentionOption {
  return { kind: 'r', id: r.id, name: r.name, color: r.color, hint: REGION_LEVEL_INFO[r.level].label }
}

export function roadOption(road: Road): MentionOption {
  return { kind: 'e', id: road.id, name: road.name, color: ROAD_COLOR, hint: 'Estrada' }
}

/** Tudo que da para mencionar no mapa, por grupo (o "@@"). */
function everything(world: World, selfId?: string): MentionGroup[] {
  const groups: MentionGroup[] = (['country', 'sea', 'zone'] as const).map((kind) => ({
    label: TERRITORY_GROUP[kind],
    items: world.territories.filter((t) => t.kind === kind && t.id !== selfId).map(territoryOption),
  }))
  groups.push({ label: 'Pontos', items: world.pois.map(poiOption) })
  groups.push({ label: 'Biomas', items: world.biomes.map(biomeOption) })
  for (const level of REGION_LEVELS) {
    groups.push({
      label: REGION_LEVEL_INFO[level].plural,
      items: (world.regions ?? []).filter((r) => r.level === level && r.id !== selfId).map(regionOption),
    })
  }
  groups.push({ label: 'Estradas', items: (world.roads ?? []).filter((r) => r.id !== selfId).map(roadOption) })
  return groups
}

/** Quantos itens cada grupo mostra antes do "e mais N". */
const PER_GROUP = 8

/** Filtra pelo que foi digitado depois do @: comecar com o texto vem antes. */
function narrow(groups: MentionGroup[], query: string): { label: string; items: MentionOption[]; more: number }[] {
  const q = fold(query)
  return groups
    .map((g) => {
      let items = g.items
      if (q) {
        const scored = items
          .map((o) => {
            const n = fold(o.name)
            const at = n.indexOf(q)
            const hintAt = o.hint ? fold(o.hint).indexOf(q) : -1
            return { o, rank: at === 0 ? 0 : at > 0 && n[at - 1] === ' ' ? 1 : at > 0 ? 2 : hintAt >= 0 ? 3 : -1 }
          })
          .filter((x) => x.rank >= 0)
        scored.sort((a, c) => a.rank - c.rank)
        items = scored.map((x) => x.o)
      }
      return { label: g.label, items: items.slice(0, PER_GROUP), more: Math.max(0, items.length - PER_GROUP) }
    })
    .filter((g) => g.items.length > 0)
}

/* -------------------------------------------------------- previa (hover) */

function snippet(text: string | undefined, world: World, size = 170): string | null {
  if (!text?.trim()) return null
  const plain = plainMentions(text, world).replace(/\s+/g, ' ').trim()
  return plain.length > size ? plain.slice(0, size).replace(/\s+\S*$/, '') + '…' : plain
}

function MentionCard({
  env,
  kind,
  id,
  label,
  rect,
}: {
  env: MentionEnv
  kind: MentionKind
  id: string
  label: string
  rect: DOMRect
}) {
  const { world } = env
  const r = resolveMention(world, kind, id)
  const lines: string[] = []
  let sub = ''
  let text: string | null = null
  if (r?.t) {
    const t = r.t
    const km2 = env.territoryStats.get(t.slot)?.km2
    sub = (t.kind === 'sea' && t.hydro ? HYDRO_INFO[t.hydro].label : t.kind === 'country' ? 'País' : t.kind === 'sea' ? 'Água' : 'Zona') + (km2 ? ' · ' + formatKm2(km2) : '')
    if (t.governo?.trim()) lines.push(t.governo.trim())
    if (t.populacao !== undefined) lines.push(formatPopulation(t.populacao))
    text = snippet(t.descricao, world)
  } else if (r?.b) {
    const b = r.b
    const km2 = env.biomeStats.get(b.slot)?.km2
    sub = BIOMES[b.type].label + (km2 ? ' · ' + formatKm2(km2) : '')
    const where = [...(env.biomeOverlap().get(b.slot) ?? [])].sort((a, c) => c[1] - a[1])[0]
    const country = where && world.territories.find((t) => t.slot === where[0])
    if (country) lines.push('Em ' + country.name)
    text = snippet(b.descricao, world) ?? BIOMES[b.type].hint ?? null
  } else if (r?.p) {
    const p = r.p
    const owner = world.territories.find((t) => t.slot === env.poiOwners.get(p.id))
    sub = POI_TYPES[p.type].label + (owner ? ' em ' + owner.name : '')
    const climate = env.placeClimate?.(Math.round(p.x), Math.round(p.y))
    if (climate) lines.push(climate)
    text = snippet(p.descricao, world)
  } else if (r?.r) {
    const region = r.r
    const km2 = env.regionStats?.[region.level].get(region.slot)?.km2
    sub = REGION_LEVEL_INFO[region.level].label + (km2 ? ' · ' + formatKm2(km2) : '')
    text = snippet(region.descricao, world)
  } else if (r?.road) {
    const km = env.roadKm?.(r.road)
    sub = 'Estrada' + (km ? ' · ' + Math.round(km).toLocaleString('pt-BR') + ' km' : '')
    text = snippet(r.road.descricao, world)
  }

  // Embaixo do link; sem espaco, em cima. Nunca para fora da janela.
  const width = 280
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
  const below = rect.bottom + 190 < window.innerHeight
  const style: React.CSSProperties = below
    ? { left, top: rect.bottom + 6, width }
    : { left, bottom: window.innerHeight - rect.top + 6, width }

  return createPortal(
    <div className="mention-card" style={style} role="tooltip">
      <div className="mention-card-head">
        <span className="swatch" style={{ background: r?.color ?? 'transparent' }} />
        <strong>{r?.name ?? label}</strong>
      </div>
      {r ? (
        <>
          <div className="mention-card-sub">{sub}</div>
          {lines.map((l) => (
            <div key={l} className="mention-card-line">
              {l}
            </div>
          ))}
          {text && <p className="mention-card-text">{text}</p>}
        </>
      ) : (
        <div className="mention-card-sub">Não existe mais: foi excluído do mapa.</div>
      )}
    </div>,
    document.body,
  )
}

/**
 * Mostra a previa ao parar o mouse sobre uma mencao ([data-mention]) dentro
 * do elemento que recebe os handlers. Serve tambem aos pontos do mapa.
 */
export function useMentionHover(env: MentionEnv) {
  const [hover, setHover] = useState<{ kind: MentionKind; id: string; label: string; rect: DOMRect } | null>(null)
  const timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!hover) return
    // Rolar ou clicar tira a previa do lugar: some.
    const hide = () => setHover(null)
    // Rolar, clicar ou dar zoom no mapa tira a previa do lugar: some.
    window.addEventListener('scroll', hide, true)
    window.addEventListener('pointerdown', hide, true)
    window.addEventListener('wheel', hide, true)
    return () => {
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('pointerdown', hide, true)
      window.removeEventListener('wheel', hide, true)
    }
  }, [hover])
  const mentionAt = (node: EventTarget | null) =>
    node instanceof Element ? node.closest<HTMLElement>('[data-mention]') : null
  return {
    onMouseOver: (e: React.MouseEvent) => {
      const el = mentionAt(e.target)
      if (!el) return
      clearTimeout(timer.current)
      timer.current = window.setTimeout(() => {
        setHover({
          kind: el.dataset.kind as MentionKind,
          id: el.dataset.id ?? '',
          label: el.dataset.label ?? el.textContent ?? '',
          rect: el.getBoundingClientRect(),
        })
      }, 220)
    },
    onMouseOut: (e: React.MouseEvent) => {
      const el = mentionAt(e.target)
      if (!el || (e.relatedTarget instanceof Node && el.contains(e.relatedTarget))) return
      clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setHover(null), 120)
    },
    card: hover && <MentionCard env={env} {...hover} />,
  }
}

/* ----------------------------------------------------------------- leitura */

/** O texto com as mencoes como links: clique vai ao lugar, hover mostra a previa. */
export function MentionText({
  text,
  env,
  onGo,
}: {
  text: string
  env: MentionEnv
  onGo: (target: Target) => void
}) {
  const hover = useMentionHover(env)
  return (
    <span onMouseOver={hover.onMouseOver} onMouseOut={hover.onMouseOut}>
      {splitMentions(text).map((s, i) => {
        if (typeof s === 'string') return s
        const r = resolveMention(env.world, s.kind, s.id)
        const data = { 'data-mention': '', 'data-kind': s.kind, 'data-id': s.id, 'data-label': s.label }
        if (!r)
          return (
            <span key={i} className="mention mention--gone" {...data}>
              {s.label}
            </span>
          )
        return (
          <a
            key={i}
            href="#"
            className="mention"
            {...data}
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              onGo(r.target)
            }}
          >
            {r.name}
          </a>
        )
      })}
      {hover.card}
    </span>
  )
}

/* ------------------------------------------------------------------ edicao */

function chipNode(kind: MentionKind, id: string, name: string, gone: boolean): HTMLSpanElement {
  const span = document.createElement('span')
  span.className = 'mention mention-chip' + (gone ? ' mention--gone' : '')
  span.contentEditable = 'false'
  span.dataset.mention = ''
  span.dataset.kind = kind
  span.dataset.id = id
  span.dataset.label = name
  span.textContent = name
  return span
}

function chipHtml(kind: MentionKind, id: string, name: string, gone = false): string {
  return chipNode(kind, id, name, gone).outerHTML
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')
}

/** O texto (com as mencoes) como HTML para o editor. */
function textToHtml(text: string, world: World): string {
  return splitMentions(text)
    .map((s) => {
      if (typeof s === 'string') return escapeHtml(s)
      const r = resolveMention(world, s.kind, s.id)
      return chipHtml(s.kind, s.id, r?.name ?? s.label, !r)
    })
    .join('')
}

/** O conteudo do editor de volta para texto, com as mencoes como tokens. */
function serialize(root: Node): string {
  let out = ''
  const walk = (node: Node) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        out += (child.nodeValue ?? '').replace(/ /g, ' ')
      } else if (child instanceof HTMLElement) {
        const { kind, id } = child.dataset
        if (child.dataset.mention !== undefined && kind && id) {
          out += mentionToken(kind as MentionKind, id, child.dataset.label || child.textContent || '')
        } else if (child.tagName === 'BR') {
          out += '\n'
        } else if (child.tagName === 'DIV' || child.tagName === 'P') {
          if (out && !out.endsWith('\n')) out += '\n'
          walk(child)
        } else {
          walk(child)
        }
      }
    })
  }
  walk(root)
  // O navegador deixa quebras de sobra no fim (o <br> de apoio).
  return out.replace(/\s+$/, '')
}

interface Trigger {
  node: Text
  start: number
  end: number
  query: string
  all: boolean
  rect: DOMRect
}

/** O "@algo" logo antes do cursor, se houver. "@@" busca no mapa todo. */
function findTrigger(root: HTMLElement): Trigger | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return null
  const node = sel.anchorNode
  if (!node || node.nodeType !== Node.TEXT_NODE || !root.contains(node)) return null
  const before = (node.nodeValue ?? '').slice(0, sel.anchorOffset)
  const at = before.lastIndexOf('@')
  if (at < 0) return null
  const query = before.slice(at + 1)
  if (query.length > 40 || /\n|\s\s|^\s/.test(query)) return null
  let start = at
  let all = false
  if (at > 0 && before[at - 1] === '@') {
    all = true
    start = at - 1
  }
  // "@" no meio de palavra (um e-mail) nao abre o menu.
  if (start > 0 && !/[\s(["'“‘—–-]/.test(before[start - 1])) return null
  const range = document.createRange()
  range.setStart(node, start)
  range.setEnd(node, start + 1)
  return { node: node as Text, start, end: sel.anchorOffset, query, all, rect: range.getBoundingClientRect() }
}

/**
 * Editor da historia: texto livre, e "@" abre o menu de mencoes. Cada mencao
 * vira um bloco inteiro (apaga de uma vez). `related` sao os grupos do "@"
 * (o que tem a ver com o lugar); "@@" procura em tudo.
 */
export function MentionEditor({
  value,
  onChange,
  env,
  related,
  selfId,
  placeholder,
  label,
}: {
  value: string
  onChange: (value: string) => void
  env: MentionEnv
  related: MentionGroup[]
  selfId?: string
  placeholder?: string
  label: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  /** O ultimo texto que o editor emitiu: igual ao value, nao redesenha. */
  const emitted = useRef<string | null>(null)
  const [trigger, setTrigger] = useState<Trigger | null>(null)
  const [active, setActive] = useState(0)
  const hover = useMentionHover(env)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || value === emitted.current) return
    el.innerHTML = textToHtml(value, env.world)
    emitted.current = value
    // So quando o texto vem de fora (outro pais, primeira vez).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  const all = useMemo(() => (trigger?.all ? everything(env.world, selfId) : null), [trigger?.all, env.world, selfId])
  const shown = trigger ? narrow(all ?? related, trigger.query) : []
  const flat = shown.flatMap((g) => g.items)

  const emit = () => {
    const el = ref.current
    if (!el) return
    const text = serialize(el)
    emitted.current = text
    onChange(text)
  }

  const current = useRef<Trigger | null>(null)
  const look = () => {
    const el = ref.current
    const next = el && document.activeElement === el ? findTrigger(el) : null
    const prev = current.current
    if (!next && !prev) return
    // Outro texto depois do @: a escolha volta para o primeiro da lista.
    if (!next || !prev || prev.query !== next.query || prev.all !== next.all) setActive(0)
    current.current = next
    setTrigger(next)
  }

  useEffect(() => {
    document.addEventListener('selectionchange', look)
    return () => document.removeEventListener('selectionchange', look)
  })

  const choose = (o: MentionOption) => {
    const el = ref.current
    if (!el || !trigger) return
    const sel = window.getSelection()!
    const range = document.createRange()
    range.setStart(trigger.node, trigger.start)
    range.setEnd(trigger.node, Math.min(trigger.end, trigger.node.length))
    sel.removeAllRanges()
    sel.addRange(range)
    // execCommand guarda o passo no desfazer do navegador (Ctrl+Z).
    if (!document.execCommand('insertHTML', false, chipHtml(o.kind, o.id, o.name) + ' ')) {
      range.deleteContents()
      const chip = chipNode(o.kind, o.id, o.name, false)
      const space = document.createTextNode(' ')
      range.insertNode(space)
      range.insertNode(chip)
      sel.collapse(space, 1)
    }
    current.current = null
    setTrigger(null)
    emit()
  }

  const insertText = (text: string) => {
    const html = textToHtml(text, env.world)
    if (!document.execCommand('insertHTML', false, html)) document.execCommand('insertText', false, text)
  }

  return (
    <>
      <div
        ref={ref}
        className="mention-editor"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        data-placeholder={placeholder}
        onInput={() => {
          emit()
          look()
        }}
        onBlur={() => {
          current.current = null
          setTrigger(null)
        }}
        onMouseOver={hover.onMouseOver}
        onMouseOut={hover.onMouseOut}
        onKeyDown={(e) => {
          if (trigger && flat.length > 0) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              const step = e.key === 'ArrowDown' ? 1 : -1
              setActive((i) => (i + step + flat.length) % flat.length)
              return
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault()
              choose(flat[Math.min(active, flat.length - 1)])
              return
            }
          }
          if (trigger && e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            current.current = null
            setTrigger(null)
            return
          }
          if (e.key.length === 1 && /[.,;:!?)\]…]/.test(e.key)) {
            // Pontuacao logo depois de uma mencao engole o espaco que veio com ela.
            const sel = window.getSelection()
            const node = sel?.anchorNode
            if (
              sel?.isCollapsed &&
              node?.nodeType === Node.TEXT_NODE &&
              sel.anchorOffset === 1 &&
              node.nodeValue?.[0] === ' ' &&
              node.previousSibling instanceof HTMLElement &&
              node.previousSibling.dataset.mention !== undefined
            )
              document.execCommand('delete')
          }
          if (e.key === 'Enter') {
            // Quebra de linha simples, sem <div> por paragrafo.
            e.preventDefault()
            document.execCommand('insertLineBreak')
          }
        }}
        onCopy={(e) => {
          const sel = window.getSelection()
          if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return
          const box = document.createElement('div')
          box.append(sel.getRangeAt(0).cloneContents())
          e.preventDefault()
          e.clipboardData.setData('text/plain', box.textContent ?? '')
          e.clipboardData.setData('application/x-valenzia-text', serialize(box))
        }}
        onCut={(e) => {
          const sel = window.getSelection()
          if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return
          const box = document.createElement('div')
          box.append(sel.getRangeAt(0).cloneContents())
          e.preventDefault()
          e.clipboardData.setData('text/plain', box.textContent ?? '')
          e.clipboardData.setData('application/x-valenzia-text', serialize(box))
          document.execCommand('delete')
        }}
        onPaste={(e) => {
          // So texto: formatacao de fora nao entra. Mencoes copiadas daqui voltam inteiras.
          e.preventDefault()
          const own = e.clipboardData.getData('application/x-valenzia-text')
          insertText(own || e.clipboardData.getData('text/plain'))
        }}
      />
      {hover.card}
      {trigger &&
        createPortal(
          <MentionMenu
            trigger={trigger}
            groups={shown}
            flat={flat}
            active={active}
            onActive={setActive}
            onChoose={choose}
          />,
          document.body,
        )}
    </>
  )
}

function MentionMenu({
  trigger,
  groups,
  flat,
  active,
  onActive,
  onChoose,
}: {
  trigger: Trigger
  groups: { label: string; items: MentionOption[]; more: number }[]
  flat: MentionOption[]
  active: number
  onActive: (i: number) => void
  onChoose: (o: MentionOption) => void
}) {
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    listRef.current?.querySelector('.mention-option.active')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const width = 300
  const left = Math.max(8, Math.min(trigger.rect.left, window.innerWidth - width - 8))
  const below = trigger.rect.bottom + 320 < window.innerHeight
  const style: React.CSSProperties = below
    ? { left, top: trigger.rect.bottom + 4, width }
    : { left, bottom: window.innerHeight - trigger.rect.top + 4, width }

  let index = -1
  return (
    <div className="mention-menu" style={style} ref={listRef} onMouseDown={(e) => e.preventDefault()}>
      <div className="mention-menu-head">
        {trigger.all ? 'Tudo no mapa' : 'Ligado a este lugar'}
        <span className="muted">{trigger.all ? '@ só o ligado' : '@@ busca em tudo'}</span>
      </div>
      {flat.length === 0 && (
        <p className="mention-menu-empty">
          Nada {trigger.query ? 'com “' + trigger.query + '”' : 'por aqui'}.
          {!trigger.all && ' Tente @@ para o mapa todo.'}
        </p>
      )}
      {groups.map((g) => (
        <div key={g.label} className="mention-menu-group">
          <div className="mention-menu-label">{g.label}</div>
          {g.items.map((o) => {
            index++
            const i = index
            return (
              <button
                key={o.kind + o.id}
                type="button"
                className={'mention-option' + (i === active ? ' active' : '')}
                onMouseEnter={() => onActive(i)}
                onClick={() => onChoose(o)}
              >
                <span className="dot" style={{ background: o.color }} />
                <span className="mention-option-name">{o.name}</span>
                {o.hint && <span className="muted small">{o.hint}</span>}
              </button>
            )
          })}
          {g.more > 0 && <div className="mention-menu-more">e mais {g.more}: continue digitando</div>}
        </div>
      ))}
    </div>
  )
}
