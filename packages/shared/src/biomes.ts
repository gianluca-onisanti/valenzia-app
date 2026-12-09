import type { BiomeType } from './domain'

/**
 * Nome, cor e grupo de cada tipo de bioma. Fica no shared porque o editor
 * (mapa, globo, vizinhos) e o servidor (miniaturas do atlas) pintam com as
 * mesmas cores.
 */
export type BiomeGroup = 'tropical' | 'temperado' | 'frio' | 'montanha' | 'umido' | 'arido' | 'especial'

export interface BiomeInfo {
  label: string
  color: string
  group: BiomeGroup
  /** Uma frase: onde ele aparece, para a dica e para a sugestao. */
  hint: string
}

export const BIOME_GROUPS: { id: BiomeGroup; label: string }[] = [
  { id: 'tropical', label: 'Tropicais' },
  { id: 'temperado', label: 'Temperados' },
  { id: 'frio', label: 'Frios' },
  { id: 'montanha', label: 'De montanha' },
  { id: 'umido', label: 'Alagados e costeiros' },
  { id: 'arido', label: 'Aridos' },
  { id: 'especial', label: 'Especiais' },
]

export const BIOMES: Record<BiomeType, BiomeInfo> = {
  selva: {
    label: 'Selva',
    color: '#15603a',
    group: 'tropical',
    hint: 'Floresta tropical umida: calor o ano todo e muita chuva.',
  },
  'floresta-estacional': {
    label: 'Floresta estacional',
    color: '#3f7f3a',
    group: 'tropical',
    hint: 'Floresta tropical que perde parte das folhas na estacao seca.',
  },
  'mata-seca': {
    label: 'Mata seca (caatinga)',
    color: '#a99a5c',
    group: 'tropical',
    hint: 'Arbustos e arvores baixas espinhentas no calor semiarido.',
  },
  savana: {
    label: 'Savana',
    color: '#c7a94a',
    group: 'tropical',
    hint: 'Capim alto com arvores esparsas, chuva so numa estacao.',
  },
  cerrado: {
    label: 'Cerrado',
    color: '#b59a45',
    group: 'tropical',
    hint: 'Savana de planalto: arvores de tronco retorcido e solo profundo.',
  },
  floresta: {
    label: 'Floresta temperada',
    color: '#2f7a3e',
    group: 'temperado',
    hint: 'Floresta de folhas largas, de clima ameno com quatro estacoes.',
  },
  'floresta-pluvial': {
    label: 'Floresta pluvial temperada',
    color: '#24684a',
    group: 'temperado',
    hint: 'Floresta fresca e encharcada nas costas que recebem o vento do mar.',
  },
  mediterraneo: {
    label: 'Mediterraneo (chaparral)',
    color: '#9a9a52',
    group: 'temperado',
    hint: 'Arbustos duros e oliveiras: verao seco, inverno chuvoso.',
  },
  pradaria: {
    label: 'Pradaria (pampa)',
    color: '#9fbf5a',
    group: 'temperado',
    hint: 'Campo aberto de capim, chuva moderada, quase sem arvores.',
  },
  estepe: {
    label: 'Estepe',
    color: '#bdb27a',
    group: 'temperado',
    hint: 'Campo seco de capim baixo, no interior dos continentes.',
  },
  taiga: {
    label: 'Taiga',
    color: '#2e5a4a',
    group: 'frio',
    hint: 'Floresta de pinheiros do frio: inverno longo e gelado.',
  },
  coniferas: {
    label: 'Floresta de coniferas',
    color: '#3d6b4f',
    group: 'frio',
    hint: 'Pinheiros e araucarias de planalto fresco.',
  },
  tundra: {
    label: 'Tundra',
    color: '#9fb3b8',
    group: 'frio',
    hint: 'Musgo, liquen e chao congelado: frio demais para arvore.',
  },
  geleira: {
    label: 'Geleira',
    color: '#dbeef5',
    group: 'frio',
    hint: 'Gelo o ano inteiro.',
  },
  'floresta-nebular': {
    label: 'Floresta nebular',
    color: '#4f8a6e',
    group: 'montanha',
    hint: 'Mata de neblina nas encostas que barram o vento umido.',
  },
  'campo-altitude': {
    label: 'Campo de altitude',
    color: '#a5b07a',
    group: 'montanha',
    hint: 'Acima da linha das arvores: capim duro e plantas na rocha.',
  },
  paramo: {
    label: 'Paramo',
    color: '#8fa889',
    group: 'montanha',
    hint: 'O alto das montanhas tropicais umidas: frio, neblina e tufos.',
  },
  'tundra-alpina': {
    label: 'Tundra alpina',
    color: '#a9b5a8',
    group: 'montanha',
    hint: 'Vegetacao rasteira no alto das montanhas frias.',
  },
  nival: {
    label: 'Neves eternas',
    color: '#eef3f6',
    group: 'montanha',
    hint: 'Rocha e neve no topo dos picos: quase nada cresce.',
  },
  montanha: {
    label: 'Montanha',
    color: '#8a8275',
    group: 'montanha',
    hint: 'Area montanhosa (prefira marcar no modo Relevo).',
  },
  colina: {
    label: 'Colina',
    color: '#a99a6d',
    group: 'montanha',
    hint: 'Area de colinas (prefira marcar no modo Relevo).',
  },
  pantano: {
    label: 'Pantano',
    color: '#5c6b3a',
    group: 'umido',
    hint: 'Terra baixa encharcada, de agua parada.',
  },
  varzea: {
    label: 'Varzea',
    color: '#6f8f4a',
    group: 'umido',
    hint: 'Planicie que o rio inunda na cheia.',
  },
  mangue: {
    label: 'Mangue',
    color: '#3f6b55',
    group: 'umido',
    hint: 'Arvores de raiz aerea na lama salgada da costa tropical.',
  },
  restinga: {
    label: 'Restinga',
    color: '#b8b87a',
    group: 'umido',
    hint: 'Arbustos sobre a areia da planicie costeira.',
  },
  'mata-ciliar': {
    label: 'Mata ciliar',
    color: '#3a7a52',
    group: 'umido',
    hint: 'A faixa de mata que acompanha os rios.',
  },
  turfeira: {
    label: 'Turfeira',
    color: '#6b6a4a',
    group: 'umido',
    hint: 'Brejo frio de musgo e turfa.',
  },
  deserto: {
    label: 'Deserto',
    color: '#e3c478',
    group: 'arido',
    hint: 'Quase nao chove: pedra, cascalho e areia.',
  },
  dunas: {
    label: 'Dunas',
    color: '#efd38c',
    group: 'arido',
    hint: 'Mar de areia no coracao dos desertos.',
  },
  'deserto-frio': {
    label: 'Deserto frio',
    color: '#c9bea0',
    group: 'arido',
    hint: 'Seco e frio: planaltos e interiores longe do mar.',
  },
  salar: {
    label: 'Salar',
    color: '#ece6da',
    group: 'arido',
    hint: 'Planicie de sal onde a agua chega e so evapora.',
  },
  oasis: {
    label: 'Oasis',
    color: '#5f9a5a',
    group: 'arido',
    hint: 'Agua no meio do deserto.',
  },
  vulcanico: {
    label: 'Vulcanico',
    color: '#7a3b32',
    group: 'especial',
    hint: 'Lava e cinza em volta de um vulcao.',
  },
}
