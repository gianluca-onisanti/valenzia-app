/**
 * Relevo: o que cada regiao do mapa e (cordilheira, planalto, fossa...). O
 * usuario marca as regioes numa camada propria (`relief`) e o editor gera a
 * altitude a partir delas (camada `elevation`). O mapa guarda as duas: a
 * primeira e a intencao, a segunda o resultado.
 *
 * As faixas vem de classificacoes reais de relevo:
 * - Kapos et al. 2000 (UNEP-WCMC): montanha por altitude, declividade e
 *   desnivel local (de 300 a 1000 m so com mais de 300 m de desnivel em 7 km;
 *   acima de 2500 m, sempre).
 * - IPT 1981: colinas com amplitude < 100 m, morros de 100 a 300 m,
 *   montanhas acima de 300 m.
 * - Oceanos: plataforma ate ~200 m, talude, planicie abissal de 4 a 6 km,
 *   dorsais subindo a ~2 km da superficie, fossas de 7 a 11 km.
 */
import type { Phase } from './domain'

export type ReliefClass =
  | 'baixada'
  | 'planicie'
  | 'colinas'
  | 'morros'
  | 'planalto'
  | 'altiplano'
  | 'montanhas'
  | 'cordilheira'
  | 'vulcao'
  | 'vale'
  | 'plataforma'
  | 'abissal'
  | 'dorsal'
  | 'fossa'
  | 'montes-submarinos'

export interface ReliefInfo {
  /** O valor gravado no pixel da camada de relevo (0 = automatico). */
  code: number
  label: string
  /** Cor da marcacao no modo Relevo. */
  color: string
  /** Onde se pinta: classe de terra no solido, de mar no liquido. */
  phase: Extract<Phase, 'solid' | 'liquid'>
  /** A faixa de altitude, para a dica. */
  range: string
  hint: string
}

export const RELIEF_INFO: Record<ReliefClass, ReliefInfo> = {
  baixada: {
    code: 1,
    label: 'Terras baixas',
    color: '#7fb77e',
    phase: 'solid',
    range: '0–100 m',
    hint: 'Baixada mal drenada, mais baixa que o entorno: tende a pantano e varzea.',
  },
  planicie: {
    code: 2,
    label: 'Planicie',
    color: '#b5d98a',
    phase: 'solid',
    range: '0–200 m',
    hint: 'Terreno plano e baixo, de sedimento.',
  },
  colinas: {
    code: 3,
    label: 'Colinas',
    color: '#e3d77c',
    phase: 'solid',
    range: '50–150 m de desnivel',
    hint: 'Ondulado suave, topos arredondados.',
  },
  morros: {
    code: 4,
    label: 'Morros e serras baixas',
    color: '#d9a85b',
    phase: 'solid',
    range: 'picos de 300 a 1.000 m',
    hint: 'Relevo movimentado, sem chegar a montanha de verdade.',
  },
  planalto: {
    code: 5,
    label: 'Planalto / chapada',
    color: '#c98b4a',
    phase: 'solid',
    range: '400–1.200 m',
    hint: 'Alto e de topo plano, com escarpa nas bordas.',
  },
  altiplano: {
    code: 6,
    label: 'Altiplano',
    color: '#a8743f',
    phase: 'solid',
    range: '2.500–4.500 m',
    hint: 'Planalto muito alto, em geral entre cordilheiras.',
  },
  montanhas: {
    code: 7,
    label: 'Montanhas',
    color: '#9b6b5a',
    phase: 'solid',
    range: 'picos de 1.500 a 3.500 m',
    hint: 'Montanhas de verdade, sem a altura de uma cordilheira.',
  },
  cordilheira: {
    code: 8,
    label: 'Cordilheira',
    color: '#7a4f4a',
    phase: 'solid',
    range: 'picos de 3.500 a 8.000 m',
    hint: 'A cadeia alta: mais alta no eixo do meio, com os maiores picos do mundo.',
  },
  vulcao: {
    code: 9,
    label: 'Vulcao',
    color: '#c4453a',
    phase: 'solid',
    range: 'cone de 1.000 a 5.000 m',
    hint: 'Marque uma area pequena: vira um cone com cratera.',
  },
  vale: {
    code: 10,
    label: 'Vale / canion',
    color: '#4f8f8a',
    phase: 'solid',
    range: 'rebaixa o terreno',
    hint: 'Trace com o pincel: abre um vale fundo ao longo do traco.',
  },
  plataforma: {
    code: 21,
    label: 'Plataforma continental',
    color: '#8fd3e8',
    phase: 'liquid',
    range: '−20 a −200 m',
    hint: 'Mar raso colado ao continente. Sem marcar, ela ja nasce na costa.',
  },
  abissal: {
    code: 22,
    label: 'Planicie abissal',
    color: '#2f5f9e',
    phase: 'liquid',
    range: '−4.000 a −5.500 m',
    hint: 'O fundo plano do oceano. E o padrao longe da costa.',
  },
  dorsal: {
    code: 23,
    label: 'Dorsal oceanica',
    color: '#5aa3a8',
    phase: 'liquid',
    range: 'crista ate ~−1.500 m',
    hint: 'Cordilheira submersa, com uma fenda no eixo. Nunca fura a superficie.',
  },
  fossa: {
    code: 24,
    label: 'Fossa',
    color: '#1b2f5e',
    phase: 'liquid',
    range: '−7.000 a −11.000 m',
    hint: 'O ponto mais fundo do mar, estreito e comprido.',
  },
  'montes-submarinos': {
    code: 25,
    label: 'Montes submarinos',
    color: '#6f8fc7',
    phase: 'liquid',
    range: 'cones ate ~−300 m',
    hint: 'Montanhas isoladas no fundo do mar.',
  },
}

export const RELIEF_CLASSES = Object.keys(RELIEF_INFO) as ReliefClass[]

/** Classe pelo codigo do pixel; 0 (automatico) e codigo desconhecido dao null. */
export const RELIEF_BY_CODE: ReadonlyMap<number, ReliefClass> = new Map(
  RELIEF_CLASSES.map((c) => [RELIEF_INFO[c].code, c]),
)

/**
 * A altitude vai para o PNG como Uint16 (o mesmo codec das outras camadas):
 * metros + este deslocamento. Cobre de −12 km (fossa) a +53 km.
 */
export const ELEVATION_OFFSET = 12000

export function toElevationValue(meters: number): number {
  return Math.max(0, Math.min(65535, Math.round(meters + ELEVATION_OFFSET)))
}

export function fromElevationValue(value: number): number {
  return value - ELEVATION_OFFSET
}

/** Os botoes do gerador. Mesma semente e mesmas marcas: o mesmo relevo. */
export interface ReliefSettings {
  seed: number
  /** Altura dos maiores picos das cordilheiras, em metros. */
  peak: number
  /** 0 a 1: o quanto o relevo e acidentado. */
  roughness: number
  /** Multiplicador da altura do interior dos continentes (0,5 a 2). */
  continent: number
  /** Passa a erosao (vales mais naturais, um pouco mais lento). */
  erosion: boolean
  /** Desloca a temperatura do planeta inteiro, em graus. */
  temperature: number
  /** Desloca a chuva do planeta inteiro (0,25 a 2,5). */
  rain: number
}

export const DEFAULT_RELIEF: Omit<ReliefSettings, 'seed'> = {
  peak: 6500,
  roughness: 0.5,
  continent: 1,
  erosion: true,
  temperature: 0,
  rain: 1,
}
