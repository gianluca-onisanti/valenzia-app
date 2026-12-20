import { useEffect, useState } from 'react'
import { REGION_LEVELS, type BodyDocument, type LayerKind, type RegionLevel } from '@valenzia/shared'
import { api, ApiError } from '../lib/api'
import { createMapBase, syncPhases, type MapBase } from '../lib/layers'
import { decodeLayer } from '../lib/store'

export interface LoadedBody {
  doc: BodyDocument
  base: MapBase
  territory: Uint16Array
  biome: Uint16Array
  /** As marcas do modo Relevo (0 = automatico em todo lugar, se nunca usado). */
  relief: Uint16Array
  /** A altitude gerada (ver ELEVATION_OFFSET); null se nunca foi gerada. */
  elevation: Uint16Array | null
  /**
   * As camadas das regioes, uma por nivel (vazias se o nivel nunca foi
   * pintado). `stored` diz quais existem no servidor: essas sempre voltam
   * no Salvar, mesmo esvaziadas.
   */
  regions: Record<RegionLevel, Uint16Array>
  storedRegions: Set<RegionLevel>
}

export type BodyState =
  | { status: 'loading'; step: string }
  | { status: 'error'; message: string; notFound: boolean }
  | { status: 'ready'; body: LoadedBody }

/**
 * Carrega um corpo inteiro do servidor: a ficha e as camadas, ja
 * decodificadas em arrays. Um corpo recem-criado so tem terreno; territorio
 * e bioma nascem vazios.
 */
export function useBody(bodyId: string, reloadKey = 0): BodyState {
  const [state, setState] = useState<BodyState>({ status: 'loading', step: 'Abrindo o mapa...' })

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading', step: 'Abrindo o mapa...' })

    async function layer(kind: LayerKind, width: number, height: number) {
      try {
        const blob = await api.getLayer(bodyId, kind)
        return await decodeLayer(blob, width, height)
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return null
        throw err
      }
    }

    async function load() {
      const doc = await api.getBody(bodyId)
      if (cancelled) return
      setState({ status: 'loading', step: 'Lendo as camadas...' })
      const [terrain, territory, biome, relief, elevation, ...regionLayers] = await Promise.all([
        layer('terrain', doc.width, doc.height),
        layer('territory', doc.width, doc.height),
        layer('biome', doc.width, doc.height),
        layer('relief', doc.width, doc.height),
        layer('elevation', doc.width, doc.height),
        ...REGION_LEVELS.map((level) => layer(level, doc.width, doc.height)),
      ])
      if (cancelled) return
      const base = createMapBase(doc.width, doc.height)
      if (terrain) base.terrain.set(terrain)
      syncPhases(base, doc.materials)
      setState({
        status: 'ready',
        body: {
          doc,
          base,
          territory: territory ?? new Uint16Array(doc.width * doc.height),
          biome: biome ?? new Uint16Array(doc.width * doc.height),
          relief: relief ?? new Uint16Array(doc.width * doc.height),
          elevation,
          regions: Object.fromEntries(
            REGION_LEVELS.map((level, i) => [level, regionLayers[i] ?? new Uint16Array(doc.width * doc.height)]),
          ) as Record<RegionLevel, Uint16Array>,
          storedRegions: new Set(REGION_LEVELS.filter((_, i) => regionLayers[i])),
        },
      })
    }

    load().catch((err: unknown) => {
      if (cancelled) return
      setState({
        status: 'error',
        message: (err as Error).message,
        notFound: err instanceof ApiError && err.status === 404,
      })
    })
    return () => {
      cancelled = true
    }
  }, [bodyId, reloadKey])

  return state
}
