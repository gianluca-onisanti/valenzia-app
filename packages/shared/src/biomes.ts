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
  { id: 'arido', label: 'Áridos' },
  { id: 'especial', label: 'Especiais' },
]

export const BIOMES: Record<BiomeType, BiomeInfo> = {
  selva: {
    label: 'Selva',
    color: '#15603a',
    group: 'tropical',
    hint: 'Floresta tropical úmida: calor o ano todo e muita chuva.',
  },
  'floresta-estacional': {
    label: 'Floresta estacional',
    color: '#3f7f3a',
    group: 'tropical',
    hint: 'Floresta tropical que perde parte das folhas na estação seca.',
  },
  'mata-seca': {
    label: 'Mata seca (caatinga)',
    color: '#a99a5c',
    group: 'tropical',
    hint: 'Arbustos e árvores baixas espinhentas no calor semiárido.',
  },
  savana: {
    label: 'Savana',
    color: '#c7a94a',
    group: 'tropical',
    hint: 'Capim alto com árvores esparsas, chuva só numa estação.',
  },
  cerrado: {
    label: 'Cerrado',
    color: '#b59a45',
    group: 'tropical',
    hint: 'Savana de planalto: árvores de tronco retorcido e solo profundo.',
  },
  floresta: {
    label: 'Floresta temperada',
    color: '#2f7a3e',
    group: 'temperado',
    hint: 'Floresta de folhas largas, de clima ameno com quatro estações.',
  },
  'floresta-pluvial': {
    label: 'Floresta pluvial temperada',
    color: '#24684a',
    group: 'temperado',
    hint: 'Floresta fresca e encharcada nas costas que recebem o vento do mar.',
  },
  mediterraneo: {
    label: 'Mediterrâneo (chaparral)',
    color: '#9a9a52',
    group: 'temperado',
    hint: 'Arbustos duros e oliveiras: verão seco, inverno chuvoso.',
  },
  pradaria: {
    label: 'Pradaria (pampa)',
    color: '#9fbf5a',
    group: 'temperado',
    hint: 'Campo aberto de capim, chuva moderada, quase sem árvores.',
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
    label: 'Floresta de coníferas',
    color: '#3d6b4f',
    group: 'frio',
    hint: 'Pinheiros e araucárias de planalto fresco.',
  },
  tundra: {
    label: 'Tundra',
    color: '#9fb3b8',
    group: 'frio',
    hint: 'Musgo, líquen e chão congelado: frio demais para árvore.',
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
    hint: 'Mata de neblina nas encostas que barram o vento úmido.',
  },
  'campo-altitude': {
    label: 'Campo de altitude',
    color: '#a5b07a',
    group: 'montanha',
    hint: 'Acima da linha das árvores: capim duro e plantas na rocha.',
  },
  paramo: {
    label: 'Páramo',
    color: '#8fa889',
    group: 'montanha',
    hint: 'O alto das montanhas tropicais úmidas: frio, neblina e tufos.',
  },
  'tundra-alpina': {
    label: 'Tundra alpina',
    color: '#a9b5a8',
    group: 'montanha',
    hint: 'Vegetação rasteira no alto das montanhas frias.',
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
    hint: 'Área montanhosa (prefira marcar no modo Relevo).',
  },
  colina: {
    label: 'Colina',
    color: '#a99a6d',
    group: 'montanha',
    hint: 'Área de colinas (prefira marcar no modo Relevo).',
  },
  pantano: {
    label: 'Pântano',
    color: '#5c6b3a',
    group: 'umido',
    hint: 'Terra baixa encharcada, de água parada.',
  },
  varzea: {
    label: 'Várzea',
    color: '#6f8f4a',
    group: 'umido',
    hint: 'Planície que o rio inunda na cheia.',
  },
  mangue: {
    label: 'Mangue',
    color: '#3f6b55',
    group: 'umido',
    hint: 'Árvores de raiz aérea na lama salgada da costa tropical.',
  },
  restinga: {
    label: 'Restinga',
    color: '#b8b87a',
    group: 'umido',
    hint: 'Arbustos sobre a areia da planície costeira.',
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
    hint: 'Quase não chove: pedra, cascalho e areia.',
  },
  dunas: {
    label: 'Dunas',
    color: '#efd38c',
    group: 'arido',
    hint: 'Mar de areia no coração dos desertos.',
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
    hint: 'Planície de sal onde a água chega e só evapora.',
  },
  oasis: {
    label: 'Oásis',
    color: '#5f9a5a',
    group: 'arido',
    hint: 'Água no meio do deserto.',
  },
  vulcanico: {
    label: 'Vulcânico',
    color: '#7a3b32',
    group: 'especial',
    hint: 'Lava e cinza em volta de um vulcão.',
  },
}
