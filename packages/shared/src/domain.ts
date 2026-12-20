/**
 * O vocabulario do mundo, compartilhado entre o editor e a API.
 *
 * Um mapa e um corpo celeste: planeta ou lua. Cada corpo tem tres camadas
 * raster (terreno, territorio e bioma), cada uma guardando um numero por
 * pixel, e as fichas que dao nome a esses numeros.
 */
import type { ReliefSettings } from './relief'

/* ------------------------------------------------------------- terreno */

/** Estado fisico de um material de terreno. */
export type Phase = 'solid' | 'liquid' | 'gas'

export const PHASES: readonly Phase[] = ['solid', 'liquid', 'gas']

/** Bit de cada fase, para estencis do tipo "so pinta em solido ou gas". */
export const PHASE_BIT: Record<Phase, number> = { solid: 1, liquid: 2, gas: 4 }

/** Indice de cada fase na tabela de consulta por codigo de material. */
export const PHASE_INDEX: Record<Phase, number> = { solid: 0, liquid: 1, gas: 2 }

export type TexturePattern = 'liso' | 'ruido' | 'faixas' | 'crateras'

export interface TextureSpec {
  pattern: TexturePattern
  /** Segunda cor do padrao; sem ela, o padrao so clareia e escurece. */
  color2?: string
  /** 0 a 1. */
  intensity?: number
  /** Tamanho do padrao, em pixels do mapa. */
  scale?: number
}

/**
 * Um material de terreno. O `code` e o numero gravado em cada pixel da
 * camada de terreno, como o `slot` dos paises.
 */
export interface Material {
  code: number
  name: string
  phase: Phase
  color: string
  texture?: TextureSpec | null
}

/* ----------------------------------------------------------- entidades */

/**
 * Que tipo de territorio, e em que fase de terreno ele pode ser pintado:
 * pais em solido, mar em liquido, zona em gas.
 */
export type TerritoryKind = 'country' | 'sea' | 'zone'

export const TERRITORY_PHASE: Record<TerritoryKind, Phase> = {
  country: 'solid',
  sea: 'liquid',
  zone: 'gas',
}

/**
 * Pais, mar ou zona. O `slot` e o numero gravado em cada pixel da camada de
 * territorio; o `id` e um uuid estavel, para outras partes do app poderem
 * apontar para ele. Separar os dois deixa renomear sem tocar na pintura.
 */
export interface Territory {
  id: string
  slot: number
  name: string
  kind: TerritoryKind
  color: string
  governo?: string
  /** Habitantes. No banco e texto; no app, numero (ver population.ts). */
  populacao?: number
  descricao?: string
  /** Posicao do rotulo em coordenadas da imagem; sem isso, usa o centro. */
  labelPos?: [number, number]
  /** So mares: que corpo d'agua e este (golfo, lago...). Ver hydro.ts do editor. */
  hydro?: HydroType
  /** O tipo segue a deteccao automatica; escolher a mao desliga. */
  autoHydro?: boolean
  /** O nome foi inventado pelo editor e acompanha o tipo; editar a mao desliga. */
  autoName?: boolean
}

/**
 * Os tipos de corpo d'agua que o editor sabe reconhecer pela forma. Delta,
 * estuario, pantano e afins nao sao formas de agua pintada: ficam de fora.
 */
export type HydroType =
  | 'oceano'
  | 'mar-aberto'
  | 'mar-interior'
  | 'mar-fechado'
  | 'golfo'
  | 'baia'
  | 'enseada'
  | 'estreito'
  | 'fiorde'
  | 'laguna'
  | 'lago'
  | 'lagoa'
  | 'rio'

export const HYDRO_TYPES: readonly HydroType[] = [
  'oceano',
  'mar-aberto',
  'mar-interior',
  'mar-fechado',
  'golfo',
  'baia',
  'enseada',
  'estreito',
  'fiorde',
  'laguna',
  'lago',
  'lagoa',
  'rio',
]

export type HydroGroup = 'salgadas' | 'paradas' | 'correntes'

export const HYDRO_INFO: Record<
  HydroType,
  { label: string; group: HydroGroup; hint: string }
> = {
  oceano: { label: 'Oceano', group: 'salgadas', hint: 'A maior extensão de água salgada, entre continentes.' },
  'mar-aberto': { label: 'Mar aberto', group: 'salgadas', hint: 'Mar ligado direto ao oceano.' },
  'mar-interior': { label: 'Mar interior', group: 'salgadas', hint: 'Mar que só fala com o oceano por um estreito.' },
  'mar-fechado': { label: 'Mar fechado', group: 'salgadas', hint: 'Sem ligação com o oceano: um grande lago salgado.' },
  golfo: { label: 'Golfo', group: 'salgadas', hint: 'Grande reentrância na costa, de boca larga.' },
  baia: { label: 'Baía', group: 'salgadas', hint: 'Como o golfo, menor e de entrada mais estreita.' },
  enseada: { label: 'Enseada', group: 'salgadas', hint: 'Baía bem pequena, de curva suave.' },
  estreito: { label: 'Estreito', group: 'salgadas', hint: 'Faixa estreita que liga dois corpos d\'água.' },
  fiorde: { label: 'Fiorde', group: 'salgadas', hint: 'Entrada longa e estreita do mar terra adentro.' },
  laguna: { label: 'Laguna', group: 'salgadas', hint: 'Água rasa quase fechada, com um canal para o mar.' },
  lago: { label: 'Lago', group: 'paradas', hint: 'Água cercada de terra, sem ligação com o oceano.' },
  lagoa: { label: 'Lagoa', group: 'paradas', hint: 'Um lago pequeno.' },
  rio: { label: 'Rio', group: 'correntes', hint: 'Curso d\'água estreito e comprido.' },
}

/**
 * Os biomas, na ordem em que aparecem (por grupo, ver BIOMES). Os dez
 * primeiros ids sao os de sempre; 'montanha' e 'colina' sao relevo, nao
 * vegetacao -- ficam para quem ja os usa, mas a sugestao nao os escolhe.
 */
export type BiomeType =
  // tropical
  | 'selva'
  | 'floresta-estacional'
  | 'mata-seca'
  | 'savana'
  | 'cerrado'
  // temperado
  | 'floresta'
  | 'floresta-pluvial'
  | 'mediterraneo'
  | 'pradaria'
  | 'estepe'
  // frio
  | 'taiga'
  | 'coniferas'
  | 'tundra'
  | 'geleira'
  // montanha
  | 'floresta-nebular'
  | 'campo-altitude'
  | 'paramo'
  | 'tundra-alpina'
  | 'nival'
  | 'montanha'
  | 'colina'
  // umido
  | 'pantano'
  | 'varzea'
  | 'mangue'
  | 'restinga'
  | 'mata-ciliar'
  | 'turfeira'
  // arido
  | 'deserto'
  | 'dunas'
  | 'deserto-frio'
  | 'salar'
  | 'oasis'
  // especial
  | 'vulcanico'

export const BIOME_TYPES: readonly BiomeType[] = [
  'selva',
  'floresta-estacional',
  'mata-seca',
  'savana',
  'cerrado',
  'floresta',
  'floresta-pluvial',
  'mediterraneo',
  'pradaria',
  'estepe',
  'taiga',
  'coniferas',
  'tundra',
  'geleira',
  'floresta-nebular',
  'campo-altitude',
  'paramo',
  'tundra-alpina',
  'nival',
  'montanha',
  'colina',
  'pantano',
  'varzea',
  'mangue',
  'restinga',
  'mata-ciliar',
  'turfeira',
  'deserto',
  'dunas',
  'deserto-frio',
  'salar',
  'oasis',
  'vulcanico',
]

/** Area de bioma pintada na segunda camada, por cima dos paises. */
export interface BiomeArea {
  id: string
  slot: number
  name: string
  type: BiomeType
  descricao?: string
  /** Criada pela sugestao do relevo; reaplicar troca so as automaticas. */
  auto?: boolean
}

export type PoiType =
  | 'capital'
  | 'cidade'
  | 'vila'
  | 'porto'
  | 'fortaleza'
  | 'ruina'
  | 'masmorra'
  | 'templo'
  | 'marco'

export const POI_TYPE_IDS: readonly PoiType[] = [
  'capital',
  'cidade',
  'vila',
  'porto',
  'fortaleza',
  'ruina',
  'masmorra',
  'templo',
  'marco',
]

export interface Poi {
  id: string
  name: string
  type: PoiType
  /** Coordenadas em pixels da imagem do mapa. */
  x: number
  y: number
  descricao?: string
}

/* ------------------------------------------------- regioes e estradas */

/**
 * Os tres niveis de regiao. Cada nivel e uma camada raster propria: dentro
 * dele um pixel tem um dono so, mas entre niveis tudo se sobrepoe -- uma
 * regiao pode estar em dois continentes sem que um apague o outro.
 */
export type RegionLevel = 'continente' | 'regiao' | 'subregiao'

export const REGION_LEVELS: readonly RegionLevel[] = ['continente', 'regiao', 'subregiao']

export const REGION_LEVEL_INFO: Record<RegionLevel, { label: string; plural: string; novo: string }> = {
  continente: { label: 'Continente', plural: 'Continentes', novo: 'Novo continente' },
  regiao: { label: 'Região', plural: 'Regiões', novo: 'Nova região' },
  subregiao: { label: 'Sub-região', plural: 'Sub-regiões', novo: 'Nova sub-região' },
}

/** Continente, regiao ou sub-regiao. O `slot` vale dentro do proprio nivel. */
export interface Region {
  id: string
  slot: number
  level: RegionLevel
  name: string
  color: string
  descricao?: string
  /** Posicao do rotulo em coordenadas da imagem; sem isso, usa o centro. */
  labelPos?: [number, number]
}

/**
 * Uma estrada: so ilustrativa, marca por onde da para andar com seguranca.
 * Os pontos sao pixels da imagem do mapa, em ordem.
 */
export interface Road {
  id: string
  name: string
  points: [number, number][]
  descricao?: string
}

/* -------------------------------------------------------------- corpos */

export type BodyOrigin = 'image' | 'blank'

/**
 * As camadas raster de um corpo: as tres de sempre, que todo corpo tem, e as
 * do relevo (as marcas e a altitude gerada), que so existem depois de usadas.
 */
export type LayerKind =
  | 'terrain'
  | 'territory'
  | 'biome'
  | 'relief'
  | 'elevation'
  | 'continente'
  | 'regiao'
  | 'subregiao'

export const LAYER_KINDS = ['terrain', 'territory', 'biome'] as const

export const OPTIONAL_LAYER_KINDS = ['relief', 'elevation', 'continente', 'regiao', 'subregiao'] as const

export const ALL_LAYER_KINDS: readonly LayerKind[] = [...LAYER_KINDS, ...OPTIONAL_LAYER_KINDS]

/**
 * Planeta ou lua nao e um campo: e quem tem `parentId` que e lua. Vincular
 * um planeta a outro ja o transforma em lua.
 */
export type BodyKind = 'planet' | 'moon'

export function bodyKindOf(body: { parentId: string | null }): BodyKind {
  return body.parentId ? 'moon' : 'planet'
}

/**
 * Aneis em volta do corpo, no plano do equador. Raios em multiplos do raio
 * do proprio corpo (Saturno: de ~1,2 a ~2,3). As faixas e falhas saem de
 * `seed`: o mesmo numero desenha sempre o mesmo anel.
 */
export interface RingSpec {
  inner: number
  outer: number
  color: string
  /** Cor da borda de fora; sem ela, o anel e de uma cor so. */
  color2?: string
  /** 0 a 1. */
  opacity: number
  seed: number
}

export interface BodyMeta {
  id: string
  name: string
  description: string
  radiusKm: number
  width: number
  height: number
  origin: BodyOrigin
  parentId: string | null
  rings: RingSpec | null
  /**
   * Inclinacao do eixo, em graus (0 a 180): Terra 23, Saturno 27, Urano 98.
   * No globo, tomba a esfera, os aneis e o plano das orbitas das luas.
   */
  axialTilt: number
  /**
   * Rotacao retrograda: o corpo gira no sentido contrario ao normal (como
   * Venus). No globo, inverte o sentido do giro automatico.
   */
  retrograde: boolean
  /**
   * Quanto dura uma volta do corpo em torno do proprio eixo (o dia sideral),
   * em horas. null: num planeta, 24 h; numa lua, travada pela mare -- o dia
   * dela e a volta em torno do planeta, sempre com a mesma face para ele.
   */
  rotationHours: number | null
  /** So luas: a distancia do centro do planeta, em km. null: o globo escolhe. */
  orbitKm: number | null
  /**
   * Em que projecao o desenho original foi feito. O mapa guardado e sempre
   * equirretangular; 'mercator' marca um desenho ja convertido (ver
   * projection.ts), para ninguem converter duas vezes.
   */
  sourceProjection: 'equirect' | 'mercator'
  /** Sobe a cada Salvar; o editor manda a que leu para detectar conflito. */
  revision: number
  createdAt: string
  updatedAt: string
}

/** O conteudo editavel de um corpo: tudo que o Salvar grava. */
export interface WorldContent {
  name: string
  materials: Material[]
  territories: Territory[]
  biomes: BiomeArea[]
  pois: Poi[]
  /** Continentes, regioes e sub-regioes (ausente em arquivos antigos). */
  regions?: Region[]
  roads?: Road[]
  /** Os botoes do gerador de relevo; null enquanto nunca foi usado. */
  relief?: ReliefSettings | null
}

export interface BodyDocument extends BodyMeta {
  materials: Material[]
  territories: Territory[]
  biomes: BiomeArea[]
  pois: Poi[]
  regions: Region[]
  roads: Road[]
  relief: ReliefSettings | null
}

export interface BodySummary extends BodyMeta {
  territoryCount: number
  poiCount: number
  hasThumbnail: boolean
}

/** Um planeta e as luas que o orbitam, como a listagem do atlas devolve. */
export interface BodyTreeNode extends BodySummary {
  moons: BodySummary[]
}

/* ----------------------------------------------------------- medidas */

export const EARTH_RADIUS_KM = 6371

/** Maior lado aceito para um mapa: o navegador guarda 3 camadas em memoria. */
export const MAX_MAP_WIDTH = 4096
export const MAX_MAP_HEIGHT = 2048
