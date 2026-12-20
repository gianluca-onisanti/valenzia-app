import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  PATTERN_IDS,
  PATTERN_LABELS,
  formatKm2,
  formatPopulation,
  formatPopulationExact,
  parsePopulation,
  HYDRO_INFO,
  HYDRO_TYPES,
  TERRITORY_PHASE,
  type HydroGroup,
  type HydroType,
  type Phase,
  type TextureSpec,
} from "@valenzia/shared";
import type {
  BiomeArea,
  BiomeType,
  Material,
  PaintLayer,
  Poi,
  PoiType,
  Region,
  Road,
  Selection,
  Territory,
  TerritoryKind,
  World,
} from "../types";
import {
  CountryRegions,
  RegionDetail,
  RegionList,
  RoadDetail,
  RoadList,
  frameRoad,
  type RegionSidebarProps,
} from "./RegionPanels";
import type { SlotStats } from "./MapView";
import type { FrameTarget } from "../lib/framing";
import { ColorInput, RangeInput } from "./DeferredInput";
import type { PhaseTotals, SliverReport, SpeckReport } from "../lib/layers";
import { BIOMES, BIOME_TYPES } from "../lib/biomes";
import { BIOME_GROUPS } from "@valenzia/shared";
import { BiomeMix } from "./BiomeMix";
import { formatDistance, type Places } from "../lib/places";
import {
  MentionEditor,
  MentionText,
  citing,
  mentionToken,
  type MentionOption,
  biomeOption,
  poiOption,
  territoryOption,
  type MentionEnv,
  type MentionGroup,
} from "./Mentions";

/** Os tipos de bioma de cada grupo, na ordem da lista. */
const BIOMES_BY_GROUP = BIOME_GROUPS.map((g) => ({
  ...g,
  types: BIOME_TYPES.filter((t) => BIOMES[t].group === g.id),
})).filter((g) => g.types.length > 0);
import { POI_TYPES, POI_TYPE_LIST } from "../lib/poiTypes";
import { inventName, renameForType, type HydroGuess } from "../lib/hydro";
import {
  ChipChoice,
  FilterBar,
  fold,
  useSavedSort,
  type FilterField,
  type SortOption,
} from "./ListFilters";

const HYDRO_GROUPS: { group: HydroGroup; label: string }[] = [
  { group: "salgadas", label: "Oceânicas e costeiras" },
  { group: "paradas", label: "Continentais paradas" },
  { group: "correntes", label: "Continentais correntes" },
];

type Tab =
  | "paises"
  | "mares"
  | "zonas"
  | "biomas"
  | "regioes"
  | "pontos"
  | "estradas"
  | "terreno";

const TAB_LABEL: Record<Tab, string> = {
  paises: "Países",
  mares: "Águas",
  zonas: "Zonas",
  biomas: "Biomas",
  regioes: "Regiões",
  pontos: "Pontos",
  estradas: "Estradas",
  terreno: "Terreno",
};

export const PHASE_LABEL: Record<Phase, string> = {
  solid: "Sólido",
  liquid: "Líquido",
  gas: "Gasoso",
};

const KIND_LABEL: Record<
  TerritoryKind,
  { one: string; many: string; new: string }
> = {
  country: { one: "País", many: "Países", new: "Novo país" },
  sea: { one: "Corpo d'água", many: "Águas", new: "Nova água" },
  zone: { one: "Zona", many: "Zonas", new: "Nova zona" },
};

const KIND_HINT: Record<TerritoryKind, string> = {
  country:
    "Crie um país e use o balde para preencher uma massa de terra inteira num clique, ou o laço e o pincel para recortar na mão.",
  sea: "Crie uma água (oceano, mar, golfo, lago, rio...) e marque a água. A tinta não sobe na terra.",
  zone: "Zonas são regiões da atmosfera de um planeta gasoso: faixas, tempestades, reinos flutuantes. A tinta só pega no gás.",
};

interface SidebarProps extends RegionSidebarProps {
  /**
   * Visualizando, o painel so mostra: listas, areas e fichas em texto. Os
   * campos, criar, excluir e armar a tinta aparecem editando.
   */
  editing: boolean;
  world: World;
  selection: Selection;
  activePaint: { layer: PaintLayer; slot: number };
  territoryStats: Map<number, SlotStats>;
  biomeStats: Map<number, SlotStats>;
  /** Pixels e km2 de cada material do terreno. */
  materialStats: Map<number, { area: number; km2: number }>;
  /** Id do ponto -> slot do territorio onde ele caiu (0 = nenhum). */
  poiOwners: Map<string, number>;
  /** Bioma -> pais -> km2 em comum, lido da pintura (ver slotOverlap). */
  biomeOverlap: () => Map<number, Map<number, number>>;
  /** Quem encosta em quem na camada de territorio: pais com pais, agua com pais. */
  territoryNeighbors: Map<number, Set<number>>;
  phaseTotals: PhaseTotals;
  onSelect: (selection: Selection) => void;
  onPaintWith: (layer: PaintLayer, slot: number) => void;
  onFocus: (x: number, y: number, scale?: number) => void;
  /** Centraliza o pais (ou bioma) e ajusta o zoom ao tamanho dele. */
  onFrame: (
    target: FrameTarget,
    which?: { kind: "territory" | "biome"; slot: number },
  ) => void;
  onCreateTerritory: (kind: TerritoryKind) => void;
  onCreateBiome: (type: BiomeType) => void;
  /** O clima do lugar numa frase (com altitude gerada), ou null. */
  placeClimate?: ((x: number, y: number) => string | null) | null;
  /** Bioma sob um ponto, vizinhos de bioma, agua mais perto: para as mencoes. */
  places: Places;
  onUpdateTerritory: (slot: number, patch: Partial<Territory>) => void;
  /** Hidrografia automatica (experimental): ligada ou nao. */
  hydroAuto: boolean;
  onHydroAuto: (on: boolean) => void;
  /** Roda a deteccao agora, sem esperar o Salvar. */
  onDetectHydro: () => void;
  /** O tipo que a deteccao acha de cada mar pintado. */
  hydroGuess: Map<number, HydroGuess>;
  onUpdateBiome: (slot: number, patch: Partial<BiomeArea>) => void;
  onDeleteTerritory: (slot: number) => void;
  onDeleteBiome: (slot: number) => void;
  onUpdatePoi: (id: string, patch: Partial<Poi>) => void;
  onDeletePoi: (id: string) => void;
  onIsolate: (slot: number) => void;
  onCreateMaterial: (phase: Phase) => void;
  onUpdateMaterial: (code: number, patch: Partial<Material>) => void;
  onDeleteMaterial: (code: number, replacement: number) => void;
  /** Manchas do terreno com ate `maxSize` pixels: contar e limpar. */
  /** Conta fora da tela; null = ja ha um pedido mais novo. */
  onCountSpecks: (maxSize: number) => Promise<SpeckReport | null>;
  onCleanSpecks: (maxSize: number) => SpeckReport;
  /** Chao sem dono colado num territorio: contar e preencher com o vizinho. */
  onCountSlivers: () => Promise<SliverReport | null>;
  onFillSlivers: () => SliverReport;
  placingPoi: PoiType | null;
  onPlacingPoi: (type: PoiType | null) => void;
}

function percent(part: number, whole: number) {
  if (!whole) return "0%";
  const p = (100 * part) / whole;
  return p < 0.1 ? "<0,1%" : p.toFixed(1).replace(".", ",") + "%";
}

/**
 * O painel tem dois niveis: a lista, ou a ficha do item escolhido. Nunca os
 * dois ao mesmo tempo -- com a ficha aberta, a lista inteira so competiria por
 * atencao e espaco.
 */
export function Sidebar(props: SidebarProps) {
  const { world, selection } = props;

  const selected = (() => {
    if (!selection) return null;
    if (selection.kind === "territory") {
      return world.territories.find((t) => t.slot === selection.slot) ?? null;
    }
    if (selection.kind === "biome") {
      return world.biomes.find((b) => b.slot === selection.slot) ?? null;
    }
    if (selection.kind === "region") {
      return (
        (world.regions ?? []).find(
          (r) => r.level === selection.level && r.slot === selection.slot,
        ) ?? null
      );
    }
    if (selection.kind === "road") {
      return (world.roads ?? []).find((r) => r.id === selection.id) ?? null;
    }
    return world.pois.find((p) => p.id === selection.id) ?? null;
  })();

  // A aba mora aqui, e nao na lista: a lista some enquanto a ficha esta
  // aberta, e voltar nao pode cair sempre em Paises.
  const [tab, setTab] = useState<Tab | null>(null);
  /**
   * De uma ficha para outra (o bioma do pais, o pais do bioma): voltar leva
   * a ficha de onde se veio, e nao a lista. Um nivel so.
   */
  const [trail, setTrail] = useState<{ from: Target; to: Target } | null>(null);
  /** Os filtros de cada aba: sobrevivem a ida e volta da ficha e a troca de aba. */
  const [filters, setFilters] = useState<Partial<Record<Tab, ListFilter>>>({});
  /** A aba aberta na ficha do territorio (Biomas, Banhado por, Pontos...). */
  const [detailTab, setDetailTab] = useState<string | null>(null);
  /**
   * Os filtros das abas da ficha, por territorio e aba ("12:biomas"): cada
   * pais guarda os seus, mesmo indo a uma ficha de bioma e voltando.
   */
  const [detailFilters, setDetailFilters] = useState<Record<string, ListFilter>>({});
  const selectedTab = selected ? tabOf(selected) : null;
  useEffect(() => {
    // Voltar da ficha leva a aba dela (a que o botao de voltar anuncia).
    if (selectedTab) setTab(selectedTab);
  }, [selectedTab]);
  useEffect(() => {
    // Escolheu outra coisa (no mapa, na lista): a volta de antes nao vale mais.
    setTrail((t) =>
      t && (!selection || !sameTarget(t.to, selection)) ? null : t,
    );
  }, [selection]);

  if (selected) {
    const fromHere =
      trail && selection && sameTarget(trail.to, selection) ? trail.from : null;
    const origin = fromHere ? nameOf(world, fromHere) : null;
    const nav: Nav = {
      go: (target) => {
        if (selection) setTrail({ from: selection, to: target });
        props.onSelect(target);
        if (target.kind === "poi") {
          const poi = world.pois.find((p) => p.id === target.id);
          if (poi) props.onFocus(poi.x, poi.y);
          return;
        }
        if (target.kind === "road") {
          const road = (world.roads ?? []).find((r) => r.id === target.id);
          if (road) frameRoad(props, road);
          return;
        }
        if (target.kind === "region") {
          const stats = props.regionStats[target.level].get(target.slot);
          if (props.editing) props.onPaintWith(target.level, target.slot);
          if (stats) props.onFrame(stats);
          return;
        }
        const stats = (
          target.kind === "territory" ? props.territoryStats : props.biomeStats
        ).get(target.slot);
        if (props.editing) props.onPaintWith(target.kind, target.slot);
        if (stats) props.onFrame(stats, target);
      },
      backTo: origin,
      back: () => {
        if (fromHere && origin) nav.go(fromHere);
        else props.onSelect(null);
        setTrail(null);
      },
    };
    return (
      <DetailPanel
        {...props}
        selected={selected}
        nav={nav}
        detailTab={detailTab}
        onDetailTab={setDetailTab}
        detailFilters={detailFilters}
        onDetailFilter={(key, patch) =>
          setDetailFilters((all) => ({ ...all, [key]: { ...(all[key] ?? NO_FILTER), ...patch } }))
        }
      />
    );
  }
  const shownTab =
    tab && tabsFor(world).includes(tab) ? tab : tabsFor(world)[0];
  return (
    <ListPanel
      {...props}
      tab={tab}
      onTab={setTab}
      filter={filters[shownTab] ?? NO_FILTER}
      onFilter={(patch) =>
        setFilters((all) => ({
          ...all,
          [shownTab]: { ...(all[shownTab] ?? NO_FILTER), ...patch },
        }))
      }
    />
  );
}

/** Todos, so os de um pais (slot), ou so os fora de qualquer pais. */
type CountryFilter = "todos" | "nenhum" | number;

type Target = NonNullable<Selection>;

/** Andar entre fichas, com a volta para a de onde se veio. */
interface Nav {
  go: (target: Target) => void;
  /** O nome da ficha de onde se veio, se for o caso. */
  backTo: string | null;
  back: () => void;
}

function sameTarget(a: Target, b: Target): boolean {
  if (a.kind === "poi" || a.kind === "road")
    return b.kind === a.kind && a.id === b.id;
  if (a.kind === "region")
    return b.kind === "region" && a.level === b.level && a.slot === b.slot;
  return (
    (b.kind === "territory" || b.kind === "biome") &&
    a.kind === b.kind &&
    a.slot === b.slot
  );
}

function nameOf(world: World, target: Target): string | null {
  if (target.kind === "territory")
    return world.territories.find((t) => t.slot === target.slot)?.name ?? null;
  if (target.kind === "biome")
    return world.biomes.find((b) => b.slot === target.slot)?.name ?? null;
  if (target.kind === "region")
    return (
      (world.regions ?? []).find(
        (r) => r.level === target.level && r.slot === target.slot,
      )?.name ?? null
    );
  if (target.kind === "road")
    return (world.roads ?? []).find((r) => r.id === target.id)?.name ?? null;
  return world.pois.find((p) => p.id === target.id)?.name ?? null;
}

type Selected = Territory | BiomeArea | Poi | Region | Road;

/** A aba onde a entidade aparece na lista. */
function tabOf(entity: Selected): Tab {
  if ("level" in entity) return "regioes";
  if ("points" in entity) return "estradas";
  if ("kind" in entity)
    return entity.kind === "sea"
      ? "mares"
      : entity.kind === "zone"
        ? "zonas"
        : "paises";
  if ("type" in entity && entity.type in BIOMES) return "biomas";
  return "pontos";
}

/* --------------------------------------------------------------- a lista */

/** As abas que fazem sentido neste corpo: sem gas, nao ha zona; sem mar, nao ha mares. */
function tabsFor(world: World): Tab[] {
  const has = (phase: Phase) => world.materials.some((m) => m.phase === phase);
  const kinds = new Set(world.territories.map((t) => t.kind));
  const tabs: Tab[] = [];
  if (has("solid") || kinds.has("country")) tabs.push("paises");
  if (has("liquid") || kinds.has("sea")) tabs.push("mares");
  if (has("gas") || kinds.has("zone")) tabs.push("zonas");
  if (has("solid") || world.biomes.length) tabs.push("biomas");
  if (has("solid") || world.regions?.length) tabs.push("regioes");
  tabs.push("pontos", "estradas", "terreno");
  return tabs;
}

/* ------------------------------------------------------------ os filtros */

/**
 * Os filtros de uma aba. Um formato so para todas; cada aba usa os campos que
 * fazem sentido para ela. Moram no Sidebar, e nao na lista, para sobreviver a
 * ida e volta da ficha (e a troca de aba).
 */
interface ListFilter {
  query: string;
  /** Paises, aguas e zonas: so os pintados, ou so os sem pintura. */
  status: "todos" | "pintados" | "vazios";
  /** Paises, aguas e zonas: so os que encostam neste territorio. */
  neighbor: number | null;
  /** Aguas: o tipo (oceano, golfo, lago...), ou as sem tipo. */
  hydro: "todos" | "sem" | HydroType;
  /** Biomas: um tipo, ou um grupo inteiro ("g:tropical"). */
  biomeType: string;
  /** Biomas: pintados a mao ou sugeridos pelo relevo. */
  origin: "todos" | "manual" | "auto";
  /** Biomas e pontos: o pais (slot), ou os fora de qualquer pais. */
  country: CountryFilter;
  /** Pontos: os tipos escolhidos (vazio = todos). */
  poiTypes: PoiType[];
  /** Terreno: a fase do material. */
  phase: "todos" | Phase;
}

const NO_FILTER: ListFilter = {
  query: "",
  status: "todos",
  neighbor: null,
  hydro: "todos",
  biomeType: "todos",
  origin: "todos",
  country: "todos",
  poiTypes: [],
  phase: "todos",
};

export type ListProps = SidebarProps & {
  filter: ListFilter;
  onFilter: (patch: Partial<ListFilter>) => void;
};

type AreaSort = "area" | "menor" | "nome" | "recente";
const AREA_SORTS: SortOption<AreaSort>[] = [
  { id: "area", label: "Maior" },
  { id: "menor", label: "Menor" },
  { id: "nome", label: "A–Z" },
  { id: "recente", label: "Recente" },
];

/** Ordena por area (maior ou menor), nome ou ordem de criacao (a mais nova antes). */
function sortByArea<T>(
  list: T[],
  sort: AreaSort,
  areaOf: (item: T) => number,
  nameOf: (item: T) => string,
): T[] {
  if (sort === "area") list.sort((a, b) => areaOf(b) - areaOf(a));
  else if (sort === "menor") list.sort((a, b) => areaOf(a) - areaOf(b));
  else if (sort === "nome")
    list.sort((a, b) => nameOf(a).localeCompare(nameOf(b), "pt-BR"));
  else list.reverse();
  return list;
}

/** Paises ordenam tambem pela populacao. */
type CountrySortId = AreaSort | "populoso" | "despovoado";
const COUNTRY_LIST_SORTS: SortOption<CountrySortId>[] = [
  ...AREA_SORTS,
  { id: "populoso", label: "Mais populoso" },
  { id: "despovoado", label: "Menos populoso" },
];

/**
 * Ordena pela populacao. Quem nao tem o numero preenchido vai para o fim nos
 * dois sentidos: "menos populoso" nao e "sem dado".
 */
function sortByPopulation(list: Territory[], most: boolean): Territory[] {
  return list.sort((a, b) => {
    const pa = a.populacao;
    const pb = b.populacao;
    if (pa === undefined || pb === undefined)
      return pa === undefined ? (pb === undefined ? 0 : 1) : -1;
    return most ? pb - pa : pa - pb;
  });
}

const STATUS_OPTIONS: { id: ListFilter["status"]; label: string }[] = [
  { id: "todos", label: "Todos" },
  { id: "pintados", label: "Pintados" },
  { id: "vazios", label: "Sem pintura" },
];

/** Select de pais: todos, um pais, ou fora de qualquer pais. */
function CountrySelect(props: {
  value: CountryFilter;
  countries: Territory[];
  onChange: (value: CountryFilter) => void;
  outside: string;
}) {
  return (
    <select
      value={String(props.value)}
      onChange={(e) => {
        const v = e.target.value;
        props.onChange(v === "todos" || v === "nenhum" ? v : Number(v));
      }}
    >
      <option value="todos">Todos</option>
      {props.countries.map((t) => (
        <option key={t.slot} value={t.slot}>
          {t.name}
        </option>
      ))}
      <option value="nenhum">{props.outside}</option>
    </select>
  );
}

function countrySummary(
  world: World,
  value: CountryFilter,
  outside: string,
): string {
  if (value === "nenhum") return outside;
  return (
    "País: " + (world.territories.find((t) => t.slot === value)?.name ?? "?")
  );
}

/* --------------------------------------------------------------- a lista */

function ListPanel(
  props: ListProps & { tab: Tab | null; onTab: (tab: Tab) => void },
) {
  const { world } = props;
  const tabs = tabsFor(world);
  const tab = props.tab && tabs.includes(props.tab) ? props.tab : tabs[0];

  return (
    <aside className="panel">
      <nav className="tabs">
        {tabs.map((t) => (
          <button
            key={t}
            className={tab === t ? "active" : ""}
            onClick={() => props.onTab(t)}
          >
            {TAB_LABEL[t]}
          </button>
        ))}
      </nav>

      <div className="panel-body">
        {tab === "paises" && (
          <TerritoryList key="country" {...props} kind="country" />
        )}
        {tab === "mares" && <TerritoryList key="sea" {...props} kind="sea" />}
        {tab === "zonas" && <TerritoryList key="zone" {...props} kind="zone" />}

        {tab === "biomas" && (
          <>
            {props.editing && (
              <details
                className="biome-new"
                open={world.biomes.length === 0 || undefined}
              >
                <summary>+ Novo bioma</summary>
                <p className="muted small hint">
                  Escolha um tipo para criar uma área nova, depois marque a área
                  com o laço, o pincel ou o balde. Bioma só pega em terreno
                  sólido.
                </p>
                {BIOMES_BY_GROUP.map((group) => (
                  <div key={group.id} className="biome-group">
                    <h4 className="biome-group-title">{group.label}</h4>
                    <div className="chips">
                      {group.types.map((type) => (
                        <button
                          key={type}
                          className="chip"
                          title={BIOMES[type].hint}
                          onClick={() => props.onCreateBiome(type)}
                        >
                          <span
                            className="dot"
                            style={{ background: BIOMES[type].color }}
                          />
                          {BIOMES[type].label}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </details>
            )}
            {!props.editing && world.biomes.length === 0 && (
              <p className="muted small hint">Nenhum ainda.</p>
            )}
            <BiomeList {...props} />
          </>
        )}

        {tab === "terreno" && <TerrainTab {...props} />}

        {tab === "pontos" && <PoiList {...props} />}

        {tab === "regioes" && <RegionList {...props} />}

        {tab === "estradas" && <RoadList {...props} />}
      </div>
    </aside>
  );
}

/** Paises, aguas ou zonas: a lista com o filtro de situacao, vizinho e (aguas) tipo. */
function TerritoryList(props: ListProps & { kind: TerritoryKind }) {
  const { world, activePaint, filter, onFilter, kind } = props;
  const sorts: SortOption<CountrySortId>[] =
    kind === "country" ? COUNTRY_LIST_SORTS : AREA_SORTS;
  const [sort, setSort] = useSavedSort<CountrySortId>(
    "territorio-" + kind,
    sorts,
    "area",
  );
  const byPopulation = sort === "populoso" || sort === "despovoado";
  const needle = fold(filter.query);
  const all = world.territories.filter((t) => t.kind === kind);
  const areaOf = (t: Territory) => props.territoryStats.get(t.slot)?.km2 ?? 0;

  // Vizinho: so os territorios que encostam em algum desta lista.
  const touching = new Set<number>();
  for (const t of all)
    for (const n of props.territoryNeighbors.get(t.slot) ?? []) touching.add(n);
  const neighbors = world.territories
    .filter((t) => touching.has(t.slot))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const neighbor =
    filter.neighbor !== null && touching.has(filter.neighbor)
      ? filter.neighbor
      : null;
  const hydroUsed = new Set(all.map((t) => t.hydro ?? null));

  const matching = all.filter(
    (t) =>
      (!needle || fold(t.name).includes(needle)) &&
      (filter.status === "todos" ||
        areaOf(t) > 0 === (filter.status === "pintados")) &&
      (neighbor === null ||
        !!props.territoryNeighbors.get(t.slot)?.has(neighbor)) &&
      (kind !== "sea" ||
        filter.hydro === "todos" ||
        (filter.hydro === "sem" ? !t.hydro : t.hydro === filter.hydro)),
  );
  const list = byPopulation
    ? sortByPopulation(matching, sort === "populoso")
    : sortByArea(matching, sort as AreaSort, areaOf, (t) => t.name);
  const whole = props.phaseTotals.km2[TERRITORY_PHASE[kind]];

  const fields: FilterField[] = [
    {
      key: "status",
      label: "Situação",
      control: (
        <ChipChoice
          value={filter.status}
          options={STATUS_OPTIONS}
          onChange={(status) => onFilter({ status })}
        />
      ),
      active: filter.status !== "todos",
      summary: filter.status === "pintados" ? "Pintados" : "Sem pintura",
      clear: () => onFilter({ status: "todos" }),
    },
  ];
  if (kind === "sea") {
    fields.push({
      key: "hydro",
      label: "Tipo",
      control: (
        <select
          value={filter.hydro}
          onChange={(e) =>
            onFilter({ hydro: e.target.value as ListFilter["hydro"] })
          }
        >
          <option value="todos">Todos</option>
          {HYDRO_GROUPS.map((g) => {
            const types = HYDRO_TYPES.filter(
              (h) => HYDRO_INFO[h].group === g.group && hydroUsed.has(h),
            );
            return (
              types.length > 0 && (
                <optgroup key={g.group} label={g.label}>
                  {types.map((h) => (
                    <option key={h} value={h}>
                      {HYDRO_INFO[h].label}
                    </option>
                  ))}
                </optgroup>
              )
            );
          })}
          {hydroUsed.has(null) && <option value="sem">Sem tipo</option>}
        </select>
      ),
      active: filter.hydro !== "todos",
      summary:
        filter.hydro === "sem"
          ? "Sem tipo"
          : filter.hydro !== "todos"
            ? HYDRO_INFO[filter.hydro].label
            : "",
      clear: () => onFilter({ hydro: "todos" }),
    });
  }
  if (neighbors.length > 0) {
    const groups: { kind: TerritoryKind; label: string }[] = [
      { kind: "country", label: "Países" },
      { kind: "sea", label: "Águas" },
      { kind: "zone", label: "Zonas" },
    ];
    fields.push({
      key: "neighbor",
      label: kind === "sea" ? "Banha ou encosta em" : "Faz fronteira com",
      control: (
        <select
          value={neighbor ?? ""}
          onChange={(e) =>
            onFilter({
              neighbor: e.target.value ? Number(e.target.value) : null,
            })
          }
        >
          <option value="">Qualquer um</option>
          {groups.map((g) => {
            const items = neighbors.filter((t) => t.kind === g.kind);
            return (
              items.length > 0 && (
                <optgroup key={g.kind} label={g.label}>
                  {items.map((t) => (
                    <option key={t.slot} value={t.slot}>
                      {t.name}
                    </option>
                  ))}
                </optgroup>
              )
            );
          })}
        </select>
      ),
      active: neighbor !== null,
      summary:
        "Encosta em " +
        (world.territories.find((t) => t.slot === neighbor)?.name ?? ""),
      clear: () => onFilter({ neighbor: null }),
    });
  }

  return (
    <>
      {props.editing && (
        <button
          className="primary"
          onClick={() => props.onCreateTerritory(kind)}
        >
          + {KIND_LABEL[kind].new}
        </button>
      )}
      {all.length === 0 && (
        <p className="muted small hint">
          {props.editing ? KIND_HINT[kind] : "Nenhum ainda."}
        </p>
      )}
      {props.editing && kind === "country" && <SliverFiller {...props} />}
      {props.editing && kind === "sea" && (
        <div className="hydro-toggle-row">
          <label
            className="hydro-toggle"
            title="Ao salvar: água isolada vira lago, canal fino vira rio, e cada mar ganha um tipo (golfo, baía...) e um nome pela forma"
          >
            <input
              type="checkbox"
              checked={props.hydroAuto}
              onChange={(e) => props.onHydroAuto(e.target.checked)}
            />
            Detectar hidrografia ao salvar{" "}
            <span className="muted">(experimental)</span>
          </label>
          {props.hydroAuto && (
            <button
              className="chip"
              title="Roda a detecção agora, sem salvar"
              onClick={props.onDetectHydro}
            >
              detectar agora
            </button>
          )}
        </div>
      )}
      {all.length > 0 && (
        <FilterBar
          query={filter.query}
          onQuery={(query) => onFilter({ query })}
          queryLabel={
            "Nome " +
            (kind === "country"
              ? "do país"
              : kind === "sea"
                ? "da água"
                : "da zona")
          }
          fields={fields}
          sort={sort}
          sorts={sorts}
          onSort={setSort}
          shown={list.length}
          total={all.length}
          noun={
            kind === "country"
              ? ["país", "países"]
              : kind === "sea"
                ? ["água", "águas"]
                : ["zona", "zonas"]
          }
        />
      )}
      {all.length > 0 && list.length === 0 && (
        <p className="muted small hint">Nada com esses filtros.</p>
      )}
      <ul className="list">
        {list.map((entity) => {
          const stats = props.territoryStats.get(entity.slot);
          const isPainting =
            props.editing &&
            activePaint.layer === "territory" &&
            activePaint.slot === entity.slot;
          return (
            <li key={entity.slot}>
              <button
                className="row"
                title={stats ? formatKm2(stats.km2) : "Ainda sem pintura"}
                onClick={() => {
                  props.onSelect({ kind: "territory", slot: entity.slot });
                  if (props.editing)
                    props.onPaintWith("territory", entity.slot);
                  if (stats)
                    props.onFrame(stats, {
                      kind: "territory",
                      slot: entity.slot,
                    });
                }}
              >
                <span className="dot" style={{ background: entity.color }} />
                <span className="row-name">{entity.name}</span>
                {isPainting && (
                  <span className="badge badge--paint">ativo</span>
                )}
                {entity.kind === "sea" && entity.hydro && (
                  <span className="badge">
                    {HYDRO_INFO[entity.hydro].label}
                  </span>
                )}
                <span className="muted small">
                  {byPopulation
                    ? entity.populacao !== undefined
                      ? formatPopulation(entity.populacao)
                      : "--"
                    : stats
                      ? percent(stats.km2, whole)
                      : "--"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

type PoiSort = "nome" | "pais" | "tipo" | "recente";
const POI_SORTS: SortOption<PoiSort>[] = [
  { id: "nome", label: "A–Z" },
  { id: "pais", label: "País" },
  { id: "tipo", label: "Tipo" },
  { id: "recente", label: "Recente" },
];

/** Os pontos: busca pelo nome do ponto ou do pais, filtro por tipo e por pais. */
function PoiList(props: ListProps) {
  const { world, filter, onFilter } = props;
  const [sort, setSort] = useSavedSort<PoiSort>("pontos", POI_SORTS, "recente");
  const needle = fold(filter.query);
  const rows = world.pois.map((poi) => ({
    poi,
    owner:
      world.territories.find((t) => t.slot === props.poiOwners.get(poi.id)) ??
      null,
  }));
  const countries = [
    ...new Map(
      rows
        .filter((r) => r.owner?.kind === "country")
        .map((r) => [r.owner!.slot, r.owner!]),
    ).values(),
  ].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const country =
    typeof filter.country === "number" &&
    !countries.some((c) => c.slot === filter.country)
      ? "todos"
      : filter.country;
  const usedTypes = POI_TYPE_LIST.filter((t) =>
    world.pois.some((p) => p.type === t),
  );
  const types = filter.poiTypes.filter((t) => usedTypes.includes(t));

  const shown = rows.filter(
    ({ poi, owner }) =>
      (!needle ||
        fold(poi.name).includes(needle) ||
        (owner !== null && fold(owner.name).includes(needle))) &&
      (types.length === 0 || types.includes(poi.type)) &&
      (country === "todos" ||
        (country === "nenhum"
          ? owner?.kind !== "country"
          : owner?.slot === country)),
  );
  const byName = (a: string, b: string) => a.localeCompare(b, "pt-BR");
  if (sort === "nome") shown.sort((a, b) => byName(a.poi.name, b.poi.name));
  else if (sort === "pais")
    shown.sort(
      (a, b) =>
        byName(a.owner?.name ?? "~", b.owner?.name ?? "~") ||
        byName(a.poi.name, b.poi.name),
    );
  else if (sort === "tipo")
    shown.sort(
      (a, b) =>
        POI_TYPE_LIST.indexOf(a.poi.type) - POI_TYPE_LIST.indexOf(b.poi.type) ||
        byName(a.poi.name, b.poi.name),
    );
  else shown.reverse();

  const toggleType = (t: PoiType) =>
    onFilter({
      poiTypes: types.includes(t)
        ? types.filter((x) => x !== t)
        : [...types, t],
    });
  const fields: FilterField[] = [];
  if (usedTypes.length > 1) {
    fields.push({
      key: "tipo",
      label: "Tipo",
      control: (
        <div className="chips">
          {usedTypes.map((t) => (
            <button
              key={t}
              type="button"
              className={"chip" + (types.includes(t) ? " active" : "")}
              aria-pressed={types.includes(t)}
              onClick={() => toggleType(t)}
            >
              <span
                className="dot"
                style={{ background: POI_TYPES[t].color }}
              />
              {POI_TYPES[t].label}
            </button>
          ))}
        </div>
      ),
      active: types.length > 0,
      summary: types.map((t) => POI_TYPES[t].label).join(", "),
      clear: () => onFilter({ poiTypes: [] }),
    });
  }
  if (countries.length > 0) {
    fields.push({
      key: "pais",
      label: "País",
      control: (
        <CountrySelect
          value={country}
          countries={countries}
          onChange={(c) => onFilter({ country: c })}
          outside="Fora de qualquer país"
        />
      ),
      active: country !== "todos",
      summary: countrySummary(world, country, "Fora de países"),
      clear: () => onFilter({ country: "todos" }),
    });
  }

  return (
    <>
      {props.editing && (
        <>
          <p className="muted small hint">
            Clique num tipo e depois no mapa. Esc sai do modo.
          </p>
          <div className="chips">
            {POI_TYPE_LIST.map((type) => (
              <button
                key={type}
                className={
                  "chip" + (props.placingPoi === type ? " active" : "")
                }
                onClick={() =>
                  props.onPlacingPoi(props.placingPoi === type ? null : type)
                }
              >
                <span
                  className="dot"
                  style={{ background: POI_TYPES[type].color }}
                />
                {POI_TYPES[type].label}
              </button>
            ))}
          </div>
        </>
      )}
      {!props.editing && world.pois.length === 0 && (
        <p className="muted small hint">Nenhum ainda.</p>
      )}

      {world.pois.length > 0 && (
        <FilterBar
          query={filter.query}
          onQuery={(query) => onFilter({ query })}
          queryLabel="Nome do ponto ou do país"
          fields={fields}
          sort={sort}
          sorts={POI_SORTS}
          onSort={setSort}
          shown={shown.length}
          total={world.pois.length}
          noun={["ponto", "pontos"]}
        />
      )}
      {world.pois.length > 0 && shown.length === 0 && (
        <p className="muted small hint">Nada com esses filtros.</p>
      )}
      <ul className="list">
        {shown.map(({ poi, owner }) => (
          <li key={poi.id}>
            <button
              className="row"
              onClick={() => {
                props.onSelect({ kind: "poi", id: poi.id });
                props.onFocus(poi.x, poi.y);
              }}
            >
              <span
                className="dot"
                style={{ background: POI_TYPES[poi.type].color }}
              />
              <span className="row-name">{poi.name}</span>
              <span className="muted small">
                {owner ? owner.name : POI_TYPES[poi.type].label}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/* ------------------------------------------------------------- terreno */

type TerrainSort = "area" | "nome" | "ordem";
const TERRAIN_SORTS: SortOption<TerrainSort>[] = [
  { id: "area", label: "Maior" },
  { id: "nome", label: "A–Z" },
  { id: "ordem", label: "Ordem de criação" },
];

/**
 * Os materiais do chao. Escolher um ja arma a ferramenta com ele; o que
 * estiver armado abre o editor de cor, fase e textura logo abaixo.
 */
function TerrainTab(props: ListProps) {
  const { world, activePaint, filter, onFilter } = props;
  const [sort, setSort] = useSavedSort<TerrainSort>(
    "terreno",
    TERRAIN_SORTS,
    "ordem",
  );
  const armed =
    props.editing && activePaint.layer === "terrain" ? activePaint.slot : -1;
  const total =
    props.phaseTotals.km2.solid +
    props.phaseTotals.km2.liquid +
    props.phaseTotals.km2.gas;
  const needle = fold(filter.query);
  const km2Of = (m: Material) => props.materialStats.get(m.code)?.km2 ?? 0;
  const phases = (["solid", "liquid", "gas"] as Phase[]).filter((p) =>
    world.materials.some((m) => m.phase === p),
  );
  const phase =
    filter.phase !== "todos" && phases.includes(filter.phase)
      ? filter.phase
      : "todos";
  const shown = world.materials.filter(
    (m) =>
      (!needle || fold(m.name).includes(needle)) &&
      (phase === "todos" || m.phase === phase),
  );
  if (sort === "area") shown.sort((a, b) => km2Of(b) - km2Of(a));
  else if (sort === "nome")
    shown.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  const fields: FilterField[] =
    phases.length > 1
      ? [
          {
            key: "fase",
            label: "Fase",
            control: (
              <ChipChoice
                value={phase}
                options={[
                  { id: "todos" as const, label: "Todas" },
                  ...phases.map((p) => ({ id: p, label: PHASE_LABEL[p] })),
                ]}
                onChange={(p) => onFilter({ phase: p })}
              />
            ),
            active: phase !== "todos",
            summary: phase !== "todos" ? PHASE_LABEL[phase] : "",
            clear: () => onFilter({ phase: "todos" }),
          },
        ]
      : [];

  return (
    <>
      <FilterBar
        query={filter.query}
        onQuery={(query) => onFilter({ query })}
        queryLabel="Nome do material"
        fields={fields}
        sort={sort}
        sorts={TERRAIN_SORTS}
        onSort={setSort}
        shown={shown.length}
        total={world.materials.length}
        noun={["material", "materiais"]}
      />
      {shown.length === 0 && (
        <p className="muted small hint">Nada com esses filtros.</p>
      )}

      <ul className="list">
        {shown.map((m) => {
          const stats = props.materialStats.get(m.code);
          const isArmed = armed === m.code;
          return (
            <li key={m.code}>
              <button
                className={
                  "row" +
                  (isArmed ? " row--open" : "") +
                  (props.editing ? "" : " row--static")
                }
                onClick={() =>
                  props.editing && props.onPaintWith("terrain", m.code)
                }
              >
                <span className="dot" style={{ background: m.color }} />
                <span className="row-name">{m.name}</span>
                {isArmed && <span className="badge badge--paint">ativo</span>}
                <span className="muted small">
                  {PHASE_LABEL[m.phase]} ·{" "}
                  {stats ? percent(stats.km2, total) : "0%"}
                </span>
              </button>
              {isArmed && <MaterialEditor {...props} material={m} />}
            </li>
          );
        })}
      </ul>

      {props.editing && (
        <>
          <h3 className="section-title">Novo material</h3>
          <div className="chips">
            {(["solid", "liquid", "gas"] as Phase[]).map((p) => (
              <button
                key={p}
                className="chip"
                onClick={() => props.onCreateMaterial(p)}
              >
                + {PHASE_LABEL[p]}
              </button>
            ))}
          </div>

          <SpeckCleaner {...props} />
        </>
      )}
    </>
  );
}

/**
 * Fiapos de terra sem dono colados num pais: a franja que o laco nao pegou.
 * So aparece quando ha algum; um clique entrega cada pixel ao pais mais perto.
 */
/** Recontagem depois que a pintura assenta: espera a mao parar de vez. */
const RECOUNT_DELAY = 1200;

function SliverFiller(props: SidebarProps) {
  const [report, setReport] = useState<SliverReport | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const { onCountSlivers, territoryStats } = props;

  // Reconta quando a pintura assenta (as estatisticas sao refeitas) -- com
  // folga, para nao varrer o mapa entre uma pincelada e a proxima.
  useEffect(() => {
    let alive = true;
    const id = window.setTimeout(() => {
      void onCountSlivers().then((r) => alive && r && setReport(r));
    }, RECOUNT_DELAY);
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [onCountSlivers, territoryStats]);

  if (done) return <p className="muted small hint">{done}</p>;
  if (!report || report.count === 0) return null;
  return (
    <div className="sliver-note">
      <p className="muted small">
        {report.count.toLocaleString("pt-BR")}{" "}
        {report.count === 1
          ? "fiapo de terra sem dono"
          : "fiapos de terra sem dono"}{" "}
        colados em países ({report.pixels.toLocaleString("pt-BR")} px).
      </p>
      <button
        className="button"
        title="Cada pixel vai para o país mais perto. Dá para desfazer."
        onClick={() => {
          const r = props.onFillSlivers();
          setDone(
            r.count.toLocaleString("pt-BR") +
              (r.count === 1 ? " fiapo preenchido." : " fiapos preenchidos.") +
              " Ctrl+Z desfaz.",
          );
          window.setTimeout(() => setDone(null), 6000);
        }}
      >
        Preencher
      </button>
    </div>
  );
}

/** Tamanhos oferecidos para a limpeza, em pixels. */
const SPECK_SIZES = [16, 32, 64, 128, 256, 512, 1024];

/**
 * Limpeza de manchas: ilhotas e lagoinhas que sobraram da imagem de origem e
 * viram pontinhos no mapa. Mostra quantas cabem no limite antes de apagar.
 */
function SpeckCleaner(props: SidebarProps) {
  const [index, setIndex] = useState(3);
  const [report, setReport] = useState<SpeckReport | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const maxSize = SPECK_SIZES[index];
  const { onCountSpecks, materialStats } = props;

  // Recontar depois que o slider para (logo), e quando o terreno muda (com
  // folga, para nao varrer o mapa entre uma pincelada e a proxima).
  const lastSize = useRef<number | null>(null);
  useEffect(() => {
    // Abrir a aba (ainda sem tamanho anterior) tambem conta logo.
    const slider = lastSize.current !== maxSize;
    lastSize.current = maxSize;
    let alive = true;
    const id = window.setTimeout(
      () => void onCountSpecks(maxSize).then((r) => alive && r && setReport(r)),
      slider ? 150 : RECOUNT_DELAY,
    );
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [maxSize, onCountSpecks, materialStats]);

  return (
    <>
      <h3 className="section-title">Limpar manchas</h3>
      <p className="muted small hint">
        Ilhotas, lagoinhas e pingos de material menores que o limite viram o
        material em volta. Dá para desfazer.
      </p>
      <label className="form-field">
        <span>Até {maxSize} px</span>
        <input
          type="range"
          min={0}
          max={SPECK_SIZES.length - 1}
          step={1}
          value={index}
          onChange={(e) => {
            setIndex(Number(e.target.value));
            setDone(null);
          }}
        />
      </label>
      <p className="muted small">
        {report === null
          ? "Contando..."
          : report.count === 0
            ? "Nenhuma mancha desse tamanho."
            : report.count +
              (report.count === 1 ? " mancha" : " manchas") +
              " · " +
              report.pixels.toLocaleString("pt-BR") +
              " px"}
      </p>
      <button
        className="button"
        disabled={!report || report.count === 0}
        onClick={() => {
          const r = props.onCleanSpecks(maxSize);
          setDone(
            r.count + (r.count === 1 ? " mancha limpa." : " manchas limpas."),
          );
          void onCountSpecks(maxSize).then((next) => next && setReport(next));
        }}
      >
        Limpar
      </button>
      {done && <p className="muted small">{done}</p>}
    </>
  );
}

function MaterialEditor(props: SidebarProps & { material: Material }) {
  const { material: m, world } = props;
  const others = world.materials.filter((x) => x.code !== m.code);
  const [replacement, setReplacement] = useState<number>(others[0]?.code ?? -1);
  const texture: TextureSpec = m.texture ?? { pattern: "liso" };
  const setTexture = (patch: Partial<TextureSpec>) =>
    props.onUpdateMaterial(m.code, { texture: { ...texture, ...patch } });

  return (
    <div className="material-editor">
      <div className="field">
        <label>Nome</label>
        <input
          value={m.name}
          onChange={(e) =>
            props.onUpdateMaterial(m.code, { name: e.target.value })
          }
        />
      </div>
      <div className="field-row">
        <div className="field">
          <label>Cor</label>
          <ColorInput
            value={m.color}
            onChange={(color) => props.onUpdateMaterial(m.code, { color })}
          />
        </div>
        <div className="field">
          <label>Fase</label>
          <select
            value={m.phase}
            onChange={(e) =>
              props.onUpdateMaterial(m.code, { phase: e.target.value as Phase })
            }
          >
            {(["solid", "liquid", "gas"] as Phase[]).map((p) => (
              <option key={p} value={p}>
                {PHASE_LABEL[p]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="field-row">
        <div className="field">
          <label>Textura</label>
          <select
            value={texture.pattern}
            onChange={(e) =>
              setTexture({ pattern: e.target.value as TextureSpec["pattern"] })
            }
          >
            {PATTERN_IDS.map((p) => (
              <option key={p} value={p}>
                {PATTERN_LABELS[p]}
              </option>
            ))}
          </select>
        </div>
        {texture.pattern !== "liso" && (
          <div className="field">
            <label title="Sem segunda cor, o padrão só clareia e escurece">
              2a cor
            </label>
            <div className="inline-controls">
              <ColorInput
                value={texture.color2 ?? m.color}
                onChange={(color2) => setTexture({ color2 })}
              />
              {texture.color2 && (
                <button
                  className="chip"
                  title="Tirar a segunda cor"
                  onClick={() => setTexture({ color2: undefined })}
                >
                  x
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {texture.pattern !== "liso" && (
        <div className="field-row">
          <div className="field">
            <label>Intensidade</label>
            <RangeInput
              min={0}
              max={1}
              step={0.05}
              value={texture.intensity ?? 0.5}
              onChange={(intensity) => setTexture({ intensity })}
            />
          </div>
          <div className="field">
            <label>Escala</label>
            <RangeInput
              min={4}
              max={512}
              step={4}
              value={texture.scale ?? 64}
              onChange={(scale) => setTexture({ scale })}
            />
          </div>
        </div>
      )}

      {others.length > 0 && (
        <div className="field">
          <label>Excluir, trocando os pixels por</label>
          <div className="inline-controls">
            <select
              value={replacement}
              onChange={(e) => setReplacement(Number(e.target.value))}
            >
              {others.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.name}
                </option>
              ))}
            </select>
            <button
              className="danger"
              onClick={() => {
                if (confirm("Excluir o material " + m.name + "?")) {
                  props.onDeleteMaterial(m.code, replacement);
                }
              }}
            >
              Excluir
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * A lista de biomas, com busca (pelo nome, pelo tipo ou pelo pais) e filtro
 * por pais, tipo e origem -- com centenas de areas sugeridas, e assim que se
 * acha uma. O pais de cada area e o que tem mais dela, lido da pintura.
 */
function BiomeList(props: ListProps) {
  const { world, activePaint, filter: f, onFilter } = props;
  const [sort, setSort] = useSavedSort<AreaSort>("biomas", AREA_SORTS, "area");
  const needle = fold(f.query);
  const overlap = props.biomeOverlap();
  const countries = new Map(
    world.territories
      .filter((t) => t.kind === "country")
      .map((t) => [t.slot, t]),
  );
  /** O pais com mais da area, e quanto dela cai no pais filtrado. */
  const mainCountry = (b: BiomeArea): Territory | null => {
    let best: Territory | null = null;
    let most = 0;
    for (const [slot, km2] of overlap.get(b.slot) ?? []) {
      const t = countries.get(slot);
      if (t && km2 > most) {
        best = t;
        most = km2;
      }
    }
    return best;
  };

  // Os paises que tem bioma, para o filtro.
  const withBiomes = new Set<number>();
  for (const inner of overlap.values())
    for (const slot of inner.keys())
      if (countries.has(slot)) withBiomes.add(slot);
  const filterCountries = [...withBiomes]
    .map((slot) => countries.get(slot)!)
    .sort((a, c) => a.name.localeCompare(c.name, "pt-BR"));
  const active: CountryFilter =
    typeof f.country === "number" && !countries.has(f.country)
      ? "todos"
      : f.country;
  const inFilter = (b: BiomeArea): number => {
    const total = props.biomeStats.get(b.slot)?.km2 ?? 0;
    if (active === "todos") return total;
    const inner = overlap.get(b.slot);
    if (active === "nenhum") {
      let owned = 0;
      for (const [slot, km2] of inner ?? [])
        if (countries.has(slot)) owned += km2;
      return total - owned > 0.001 * total ? total - owned : 0;
    }
    return inner?.get(active) ?? 0;
  };

  // Tipo: um tipo so, ou um grupo inteiro ("g:tropical"). So o que existe.
  const usedTypes = new Set(world.biomes.map((b) => b.type));
  const typeGroups = BIOMES_BY_GROUP.map((g) => ({
    ...g,
    types: g.types.filter((t) => usedTypes.has(t)),
  })).filter((g) => g.types.length > 0);
  const biomeType = f.biomeType;
  const typeMatch = (b: BiomeArea) =>
    biomeType === "todos" ||
    (biomeType.startsWith("g:")
      ? BIOMES[b.type].group === biomeType.slice(2)
      : b.type === biomeType);
  const hasAuto = world.biomes.some((b) => b.auto);
  const origin = hasAuto ? f.origin : "todos";

  const rows = world.biomes
    .map((b) => ({ b, km2: inFilter(b), owner: mainCountry(b) }))
    .filter(({ km2 }) => active === "todos" || km2 > 0);
  const shown = sortByArea(
    rows.filter(
      ({ b, owner }) =>
        (!needle ||
          fold(b.name).includes(needle) ||
          fold(BIOMES[b.type].label).includes(needle) ||
          (owner !== null && fold(owner.name).includes(needle))) &&
        typeMatch(b) &&
        (origin === "todos" || !!b.auto === (origin === "auto")),
    ),
    sort,
    (r) => r.km2,
    (r) => r.b.name,
  );
  const whole =
    typeof active === "number"
      ? (props.territoryStats.get(active)?.km2 ?? 0)
      : props.phaseTotals.km2.solid;

  const fields: FilterField[] = [];
  if (filterCountries.length > 0) {
    fields.push({
      key: "pais",
      label: "País",
      control: (
        <CountrySelect
          value={active}
          countries={filterCountries}
          onChange={(c) => onFilter({ country: c })}
          outside="Fora de qualquer país"
        />
      ),
      active: active !== "todos",
      summary: countrySummary(world, active, "Fora de países"),
      clear: () => onFilter({ country: "todos" }),
    });
  }
  if (usedTypes.size > 1) {
    const groupLabel = BIOME_GROUPS.find(
      (g) => "g:" + g.id === biomeType,
    )?.label;
    fields.push({
      key: "tipo",
      label: "Tipo",
      control: (
        <select
          value={biomeType}
          onChange={(e) => onFilter({ biomeType: e.target.value })}
        >
          <option value="todos">Todos</option>
          {typeGroups.map((g) => (
            <optgroup key={g.id} label={g.label}>
              {g.types.length > 1 && (
                <option value={"g:" + g.id}>
                  Todos os {g.label.toLowerCase()}
                </option>
              )}
              {g.types.map((t) => (
                <option key={t} value={t}>
                  {BIOMES[t].label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      ),
      active: biomeType !== "todos",
      summary:
        groupLabel ??
        (biomeType in BIOMES ? BIOMES[biomeType as BiomeType].label : ""),
      clear: () => onFilter({ biomeType: "todos" }),
    });
  }
  if (hasAuto) {
    fields.push({
      key: "origem",
      label: "Origem",
      control: (
        <ChipChoice
          value={origin}
          options={[
            { id: "todos", label: "Todos" },
            { id: "manual", label: "Pintados à mão" },
            { id: "auto", label: "Automáticos" },
          ]}
          onChange={(o) => onFilter({ origin: o })}
        />
      ),
      active: origin !== "todos",
      summary: origin === "auto" ? "Automáticos" : "À mão",
      clear: () => onFilter({ origin: "todos" }),
    });
  }

  if (world.biomes.length === 0) return null;
  return (
    <>
      <FilterBar
        query={f.query}
        onQuery={(query) => onFilter({ query })}
        queryLabel="Nome, tipo ou país"
        fields={fields}
        sort={sort}
        sorts={AREA_SORTS}
        onSort={setSort}
        shown={shown.length}
        total={world.biomes.length}
        noun={["bioma", "biomas"]}
      />
      {shown.length === 0 && (
        <p className="muted small hint">Nada com esses filtros.</p>
      )}
      <ul className="list">
        {shown.map(({ b: biome, km2, owner }) => {
          const stats = props.biomeStats.get(biome.slot);
          const isPainting =
            props.editing &&
            activePaint.layer === "biome" &&
            activePaint.slot === biome.slot;
          return (
            <li key={biome.slot}>
              <button
                className="row"
                title={
                  BIOMES[biome.type].label +
                  (stats
                    ? " · " + formatKm2(stats.km2)
                    : " · ainda sem pintura") +
                  (owner ? " · " + owner.name : "")
                }
                onClick={() => {
                  props.onSelect({ kind: "biome", slot: biome.slot });
                  if (props.editing) props.onPaintWith("biome", biome.slot);
                  if (stats)
                    props.onFrame(stats, { kind: "biome", slot: biome.slot });
                }}
              >
                <span
                  className="dot"
                  style={{ background: BIOMES[biome.type].color }}
                />
                <span className="row-name">{biome.name}</span>
                {isPainting && (
                  <span className="badge badge--paint">ativo</span>
                )}
                {biome.auto && !isPainting && (
                  <span
                    className="badge"
                    title="Sugerido pelo relevo e pelo clima"
                  >
                    auto
                  </span>
                )}
                <span className="muted small row-side">
                  {active === "todos"
                    ? (owner?.name ?? "--")
                    : stats
                      ? percent(km2, whole)
                      : "--"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/* ---------------------------------------------------------------- a ficha */

export type DetailProps = SidebarProps & {
  nav: Nav;
  onBack: () => void;
  /** A aba aberta na ficha: fica ao ir e voltar entre fichas. */
  detailTab: string | null;
  onDetailTab: (tab: string) => void;
  detailFilters: Record<string, ListFilter>;
  onDetailFilter: (key: string, patch: Partial<ListFilter>) => void;
};

function DetailPanel(
  props: SidebarProps & {
    selected: Selected;
    nav: Nav;
    detailTab: string | null;
    onDetailTab: (tab: string) => void;
    detailFilters: Record<string, ListFilter>;
    onDetailFilter: (key: string, patch: Partial<ListFilter>) => void;
  },
) {
  const { selected } = props;
  const back = props.nav.back;

  if ("level" in selected)
    return <RegionDetail {...props} region={selected} onBack={back} />;
  if ("points" in selected)
    return <RoadDetail {...props} road={selected} onBack={back} />;
  if ("kind" in selected)
    return <TerritoryDetail {...props} t={selected} onBack={back} />;
  if ("type" in selected && selected.type in BIOMES) {
    return <BiomeDetail {...props} b={selected as BiomeArea} onBack={back} />;
  }
  return <PoiDetail {...props} poi={selected as Poi} onBack={back} />;
}

export function DetailHead({
  onBack,
  backLabel,
  meta,
  action,
  children,
}: {
  onBack: () => void;
  backLabel: string;
  /** Tipo e area, no canto direito da linha do voltar. */
  meta?: React.ReactNode;
  /** Botao opcional na ponta direita, na mesma linha do voltar. */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <header className="detail-head">
      <div className="detail-top">
        <button className="back" onClick={onBack}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M14 5l-7 7 7 7"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span className="back-label">{backLabel}</span>
        </button>
        {meta}
        {action}
      </div>
      {children}
    </header>
  );
}

/** O "+" da ficha: cria outro do mesmo tipo sem voltar para a lista. */
export function NewButton({
  label,
  active,
  onClick,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={"icon-button" + (active ? " active" : "")}
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12 5v14M5 12h14"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    </button>
  );
}

/** As abas da ficha de um territorio. */
type DetailTab = "biomas" | "aguas" | "paises" | "ligacoes" | "pontos";

/**
 * A ficha de um pais, agua ou zona. Em cima, fixo: o nome, o tipo e a area
 * (no canto, junto do olhinho), os campos e, no pais, a barra de biomas.
 * Embaixo, em abas, as listas -- biomas, aguas, pontos --, e so elas rolam:
 * o principal continua a vista.
 */
function TerritoryDetail(props: DetailProps & { t: Territory }) {
  const { t, world } = props;
  const stats = props.territoryStats.get(t.slot);
  const whole = props.phaseTotals.km2[TERRITORY_PHASE[t.kind]];
  const label = KIND_LABEL[t.kind];
  const kindText = t.kind === "sea" && t.hydro ? HYDRO_INFO[t.hydro].label : label.one;
  const share = stats
    ? percent(stats.km2, whole) +
      " do " +
      (t.kind === "country" ? "solo" : t.kind === "sea" ? "mar" : "gás")
    : null;

  // As listas das abas.
  const near = props.territoryNeighbors.get(t.slot);
  const byName = (a: Territory, c: Territory) => a.name.localeCompare(c.name, "pt-BR");
  const touching = world.territories.filter((o) => near?.has(o.slot));
  const countries = touching.filter((o) => o.kind === "country").sort(byName);
  const waters = touching.filter((o) => o.kind === "sea").sort(byName);
  const inside = world.pois.filter((poi) => props.poiOwners.get(poi.id) === t.slot);
  const bio = t.kind === "country" ? countryBiomes(props, t.slot) : null;
  const inland = t.hydro ? HYDRO_INFO[t.hydro].group !== "salgadas" : false;

  const tabs: { id: DetailTab; label: string; count: number }[] = [];
  if (bio) tabs.push({ id: "biomas", label: "Biomas", count: bio.rows.length });
  if (t.kind === "country" && waters.length > 0)
    tabs.push({ id: "aguas", label: "Banhado por", count: waters.length });
  if (t.kind === "sea") {
    tabs.push({ id: "paises", label: inland ? "Às margens" : "Banha", count: countries.length });
    if (waters.length > 0) tabs.push({ id: "ligacoes", label: "Liga-se a", count: waters.length });
  }
  tabs.push({ id: "pontos", label: "Pontos", count: inside.length });
  const tab = tabs.find((x) => x.id === props.detailTab)?.id ?? tabs[0].id;
  // O "@" da historia oferece o que tem a ver com este lugar.
  const related: MentionGroup[] = [
    { label: "Pontos " + (t.kind === "country" ? "no país" : "aqui"), items: inside.map(poiOption) },
    ...(bio ? [{ label: "Biomas no país", items: bio.rows.map((r) => biomeOption(r.b)) }] : []),
    {
      label: t.kind === "country" ? "Águas que banham" : "Águas ligadas",
      items: waters.map(territoryOption),
    },
    {
      label: t.kind === "country" ? "Países vizinhos" : t.kind === "sea" ? "Países às margens" : "Países",
      items: countries.map(territoryOption),
    },
  ];
  if (props.editing) {
    const own = new Set(bio?.rows.map((r) => r.b.slot));
    if (t.kind === "sea") {
      // Os biomas da costa: os que encostam nesta agua.
      const waters = props.places.biomeWaters();
      const coast = world.biomes.filter((b) => waters.get(b.slot)?.has(t.slot));
      for (const b of coast) own.add(b.slot);
      related.push({ label: "Biomas na costa", items: coast.map(biomeOption) });
    }
    const anchor = stats?.anchor;
    if (anchor) {
      // Primeiro os do outro lado da fronteira (encostam nos biomas daqui);
      // depois o resto, pela distancia ao centro.
      const neighbors = props.places.biomeNeighbors();
      const across = new Set<number>();
      for (const slot of own)
        for (const n of neighbors.get(slot) ?? []) if (!own.has(n)) across.add(n);
      const near = nearBiomes(props, anchor[0], anchor[1], own, Infinity);
      const slotOf = new Map(world.biomes.map((b) => [b.id, b.slot]));
      const first = near.filter((o) => across.has(slotOf.get(o.id) ?? 0));
      const rest = near.filter((o) => !across.has(slotOf.get(o.id) ?? 0));
      related.push({
        label: t.kind === "country" ? "Biomas próximos (fora do país)" : "Biomas próximos",
        items: [...first.map((o) => ({ ...o, hint: o.hint?.replace(/ · .*$/, " · na divisa") })), ...rest.slice(0, NEAR_LIMIT)],
      });
    }
  }
  // A historia aberta por inteiro toma o lugar das abas, que ficam inativas.
  // Guarda o slot: trocar de pais fecha.
  const [storySlot, setStorySlot] = useState<number | null>(null);
  const storyOpen = !props.editing && storySlot === t.slot && !!t.descricao?.trim();
  const filterKey = t.slot + ":" + tab;
  const tabFilter = {
    filter: props.detailFilters[filterKey] ?? NO_FILTER,
    onFilter: (patch: Partial<ListFilter>) => props.onDetailFilter(filterKey, patch),
  };

  return (
    <aside className="panel">
      <DetailHead
        onBack={props.onBack}
        backLabel={props.nav.backTo ?? label.many}
        meta={
          <span className="detail-meta" title={stats ? formatKm2(stats.km2) + " · " + share : undefined}>
            <span>
              {kindText}
              {share && " · " + share}
            </span>
            {stats && <span>{formatKm2(stats.km2)}</span>}
            {t.kind === "country" && t.populacao !== undefined && (
              <span title={formatPopulationExact(t.populacao) + " habitantes"}>
                {formatPopulation(t.populacao)}
              </span>
            )}
          </span>
        }
        action={
          <div className="detail-actions">
            {props.editing && (
              <NewButton label={label.new} onClick={() => props.onCreateTerritory(t.kind)} />
            )}
            <button
              className="icon-button"
              disabled={!stats}
              aria-label={"Ver o recorte de " + t.name}
              title={stats ? "Ver o recorte, com os vizinhos em cinza" : "Pinte o território primeiro"}
              onClick={() => props.onIsolate(t.slot)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M2 12s3.8-6 10-6 10 6 10 6-3.8 6-10 6-10-6-10-6z"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinejoin="round"
                />
                <circle cx="12" cy="12" r="3.1" fill="currentColor" />
              </svg>
            </button>
          </div>
        }
      >
        {props.editing ? (
          <>
            <Title
              editing
              value={t.name}
              onChange={(name) =>
                props.onUpdateTerritory(t.slot, t.kind === "sea" ? { name, autoName: false } : { name })
              }
            />
            <div className="swatch-row">
              {t.kind === "sea" ? (
                // Mar nao escolhe cor: e sempre a da agua.
                <>
                  <span className="swatch" style={{ background: t.color }} />
                  <span className="muted small">cor da água</span>
                </>
              ) : (
                <ColorInput value={t.color} onChange={(color) => props.onUpdateTerritory(t.slot, { color })} />
              )}
              <button className="chip" onClick={() => props.onPaintWith("territory", t.slot)}>
                pintar com este
              </button>
            </div>
            {t.kind === "sea" && <HydroEditor {...props} sea={t} />}
          </>
        ) : (
          <>
            <div className="detail-title">
              <span className="swatch" style={{ background: t.color }} />
              <Title editing={false} value={t.name} onChange={() => {}} />
            </div>
            {t.kind === "country" && t.governo?.trim() && (
              <p className="detail-gov" title="Governo">
                {t.governo}
              </p>
            )}
            <CountryRegions {...props} slot={t.slot} />
          </>
        )}
      </DetailHead>

      <div className={"detail-fixed" + (storyOpen ? " detail-fixed--story" : "")}>
        {props.editing ? (
          <>
            {t.kind === "country" && (
              <>
                <Field
                  editing
                  label="Governo"
                  value={t.governo}
                  onChange={(v) => props.onUpdateTerritory(t.slot, { governo: v })}
                />
                <PopulationField
                  value={t.populacao}
                  onChange={(populacao) => props.onUpdateTerritory(t.slot, { populacao })}
                />
              </>
            )}
            <div className="field">
              <label>{t.kind === "country" ? "História" : "Descrição"}</label>
              <MentionEditor
                label={t.kind === "country" ? "História" : "Descrição"}
                value={t.descricao ?? ""}
                onChange={(v) => props.onUpdateTerritory(t.slot, { descricao: v })}
                env={props}
                related={related}
                selfId={t.id}
                placeholder={"Escreva... @ menciona algo " + (t.kind === "country" ? "do país" : "daqui") + ", @@ qualquer lugar do mapa"}
              />
              <p className="muted small mention-tip">
                <kbd>@</kbd> pontos, biomas, águas e vizinhos · <kbd>@@</kbd> o mapa todo
              </p>
            </div>
          </>
        ) : (
          <Story
            label={t.kind === "country" ? "História" : "Descrição"}
            text={t.descricao}
            env={props}
            onGo={props.nav.go}
            open={storyOpen}
            onOpen={(open) => setStorySlot(open ? t.slot : null)}
          />
        )}
        {!props.editing && !storyOpen && <MentionedIn {...props} id={t.id} />}
        {bio && bio.rows.length > 0 && (
          <BiomeMix mix={bio.mix} whole={bio.land} areas={bio.rows.length} />
        )}
      </div>

      <nav
        className={"tabs detail-tabs" + (storyOpen ? " detail-tabs--off" : "")}
        title={storyOpen ? "Feche a história para voltar às abas" : undefined}
      >
        {tabs.map((x) => (
          <button
            key={x.id}
            className={tab === x.id && !storyOpen ? "active" : ""}
            aria-pressed={tab === x.id && !storyOpen}
            onClick={() => {
              setStorySlot(null);
              props.onDetailTab(x.id);
            }}
          >
            {x.label} <span className="badge">{x.count}</span>
          </button>
        ))}
      </nav>

      {!storyOpen && (
        <div className="panel-body detail-tab-body">
          {tab === "biomas" && bio && <DetailBiomes {...props} {...tabFilter} bio={bio} />}
          {tab === "aguas" && <DetailWaters {...props} {...tabFilter} kind="aguas" waters={waters} />}
          {tab === "ligacoes" && <DetailWaters {...props} {...tabFilter} kind="ligacoes" waters={waters} />}
          {tab === "paises" && <DetailCountries {...props} {...tabFilter} countries={countries} />}
          {tab === "pontos" && <TerritoryPois {...props} {...tabFilter} inside={inside} />}
        </div>
      )}

      {props.editing && (
        <footer className="detail-foot">
          <button
            className="danger"
            onClick={() => {
              if (confirm("Excluir " + t.name + " e apagar a pintura dele?")) {
                props.onDeleteTerritory(t.slot);
              }
            }}
          >
            Excluir {label.one.toLowerCase()}
          </button>
        </footer>
      )}
    </aside>
  );
}

function BiomeDetail(props: DetailProps & { b: BiomeArea }) {
  const { b } = props;
  const stats = props.biomeStats.get(b.slot);

  return (
    <aside className="panel">
      <DetailHead
        onBack={props.onBack}
        backLabel={props.nav.backTo ?? "Biomas"}
        action={
          props.editing && (
            <NewButton
              label={"Novo bioma: " + BIOMES[b.type].label.toLowerCase()}
              onClick={() => props.onCreateBiome(b.type)}
            />
          )
        }
      >
        <Title
          editing={props.editing}
          value={b.name}
          onChange={(name) => props.onUpdateBiome(b.slot, { name })}
        />
        <div className="swatch-row">
          <span
            className="swatch"
            style={{ background: BIOMES[b.type].color }}
          />
          {props.editing ? (
            <select
              value={b.type}
              onChange={(e) =>
                props.onUpdateBiome(b.slot, {
                  type: e.target.value as BiomeType,
                })
              }
            >
              {BIOMES_BY_GROUP.map((group) => (
                <optgroup key={group.id} label={group.label}>
                  {group.types.map((t) => (
                    <option key={t} value={t}>
                      {BIOMES[t].label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          ) : (
            <span className="muted small">{BIOMES[b.type].label}</span>
          )}
          {props.editing && (
            <button
              className="chip"
              onClick={() => props.onPaintWith("biome", b.slot)}
            >
              pintar
            </button>
          )}
        </div>
        {stats && (
          <p className="muted small">
            {formatKm2(stats.km2)} ·{" "}
            {percent(stats.km2, props.phaseTotals.km2.solid)} do solo
          </p>
        )}
        <p className="muted small">{BIOMES[b.type].hint}</p>
        {b.auto && (
          <p className="small biome-auto-note">
            Automático: sugerido pelo relevo e pelo clima. Aplicar de novo a
            sugestão troca este bioma; mexer na ficha o torna seu.
          </p>
        )}
      </DetailHead>

      <div className="panel-body">
        <Description
          key={b.id}
          {...props}
          value={b.descricao}
          onChange={(v) => props.onUpdateBiome(b.slot, { descricao: v })}
          related={() => biomeRelated(props, b)}
          selfId={b.id}
          tip="países, pontos, biomas vizinhos e águas"
        />
        {!props.editing && <MentionedIn {...props} id={b.id} />}
        <BiomeCountries {...props} b={b} />
        {props.editing && (
          <button
            className="danger"
            onClick={() => {
              if (confirm("Excluir " + b.name + " e apagar a pintura dela?")) {
                props.onDeleteBiome(b.slot);
              }
            }}
          >
            Excluir
          </button>
        )}
      </div>
    </aside>
  );
}

function PoiDetail(props: DetailProps & { poi: Poi }) {
  const { poi } = props;
  const ownerSlot = props.poiOwners.get(poi.id) ?? 0;
  const owner = props.world.territories.find((t) => t.slot === ownerSlot);

  return (
    <aside className="panel">
      <DetailHead
        onBack={props.onBack}
        backLabel={props.nav.backTo ?? "Pontos"}
        action={
          props.editing && (
            <NewButton
              label={
                "Novo ponto: " +
                POI_TYPES[poi.type].label.toLowerCase() +
                " (clique no mapa)"
              }
              active={props.placingPoi === poi.type}
              onClick={() =>
                props.onPlacingPoi(
                  props.placingPoi === poi.type ? null : poi.type,
                )
              }
            />
          )
        }
      >
        <Title
          editing={props.editing}
          value={poi.name}
          onChange={(name) => props.onUpdatePoi(poi.id, { name })}
        />
        <div className="swatch-row">
          <span
            className="dot"
            style={{ background: POI_TYPES[poi.type].color }}
          />
          {props.editing ? (
            <select
              value={poi.type}
              onChange={(e) =>
                props.onUpdatePoi(poi.id, { type: e.target.value as PoiType })
              }
            >
              {POI_TYPE_LIST.map((t) => (
                <option key={t} value={t}>
                  {POI_TYPES[t].label}
                </option>
              ))}
            </select>
          ) : (
            <span className="small">{POI_TYPES[poi.type].label}</span>
          )}
          <span className="muted small">
            {Math.round(poi.x)}, {Math.round(poi.y)}
          </span>
        </div>
      </DetailHead>

      <div className="panel-body">
        <div className="field">
          <label>Fica em</label>
          {owner ? (
            <button
              className="row row--inline"
              onClick={() =>
                props.nav.go({ kind: "territory", slot: owner.slot })
              }
            >
              <span className="dot" style={{ background: owner.color }} />
              <span className="row-name">{owner.name}</span>
            </button>
          ) : (
            <p className="muted small">
              {props.editing
                ? "Território sem dono. Pinte um país por baixo e o ponto passa a ser dele sozinho."
                : "Território sem dono."}
            </p>
          )}
        </div>

        {props.placeClimate && (
          <div className="field">
            <label>Clima</label>
            <p className="small poi-climate">
              {props.placeClimate(poi.x, poi.y) ?? "Calculando o clima..."}
            </p>
          </div>
        )}

        <Description
          key={poi.id}
          {...props}
          value={poi.descricao}
          onChange={(v) => props.onUpdatePoi(poi.id, { descricao: v })}
          related={() => poiRelated(props, poi)}
          selfId={poi.id}
          tip="onde fica, pontos, águas e biomas perto"
        />
        {!props.editing && <MentionedIn {...props} id={poi.id} />}
        {props.editing && (
          <button className="danger" onClick={() => props.onDeletePoi(poi.id)}>
            Excluir ponto
          </button>
        )}
      </div>
    </aside>
  );
}

/* -------------------------------------------- mencoes: descricao e citacoes */

/**
 * A descricao de um bioma ou ponto: editando, o editor com "@"; lendo, duas
 * linhas e "ver mais", com as mencoes como links.
 */
export function Description(
  props: DetailProps & {
    value?: string;
    onChange: (value: string) => void;
    related: () => MentionGroup[];
    selfId: string;
    tip: string;
  },
) {
  const [open, setOpen] = useState(false);
  if (!props.editing)
    return (
      <Story
        label="Descrição"
        text={props.value}
        env={props}
        onGo={props.nav.go}
        open={open}
        onOpen={setOpen}
      />
    );
  return (
    <div className="field">
      <label>Descrição</label>
      <MentionEditor
        label="Descrição"
        value={props.value ?? ""}
        onChange={props.onChange}
        env={props}
        related={props.related()}
        selfId={props.selfId}
        placeholder="Escreva... @ menciona algo daqui, @@ qualquer lugar do mapa"
      />
      <p className="muted small mention-tip">
        <kbd>@</kbd> {props.tip} · <kbd>@@</kbd> o mapa todo
      </p>
    </div>
  );
}

/** Quem cita este lugar no proprio texto, como links (com previa). */
export function MentionedIn(props: DetailProps & { id: string }) {
  const sources = citing(props.world, props.id);
  if (sources.length === 0) return null;
  const text = sources.map((x) => mentionToken(x.kind, x.id, x.name)).join(", ");
  return (
    <div className="field mentioned-in">
      <label>Mencionado em</label>
      <p className="small">
        <MentionText text={text} env={props} onGo={props.nav.go} />
      </p>
    </div>
  );
}

/** Quantos itens os grupos "proximos" levam (o menu mostra 8 e filtra o resto). */
const NEAR_LIMIT = 40;

/** Biomas mais perto de (x, y), pelo ponto central de cada um, com a distancia. */
function nearBiomes(
  props: DetailProps,
  x: number,
  y: number,
  exclude: Set<number>,
  limit = NEAR_LIMIT,
): MentionOption[] {
  const out: { b: BiomeArea; km: number }[] = [];
  for (const b of props.world.biomes) {
    if (exclude.has(b.slot)) continue;
    const a = props.biomeStats.get(b.slot)?.anchor;
    if (a) out.push({ b, km: props.places.distanceKm(x, y, a[0], a[1]) });
  }
  out.sort((p, q) => p.km - q.km);
  return out
    .slice(0, limit)
    .map(({ b, km }) => ({ ...biomeOption(b), hint: BIOMES[b.type].label + " · " + formatDistance(km) }));
}

/** O "@" na ficha do bioma: onde ele fica, o que tem dentro e em volta. */
function biomeRelated(props: DetailProps, b: BiomeArea): MentionGroup[] {
  const { world, places } = props;
  const bySlot = (slot: number) => world.territories.find((t) => t.slot === slot);
  const countries = [...(props.biomeOverlap().get(b.slot) ?? [])]
    .sort((p, q) => q[1] - p[1])
    .map(([slot]) => bySlot(slot))
    .filter((t): t is Territory => t?.kind === "country");
  const neighbors = places.biomeNeighbors().get(b.slot) ?? new Set<number>();
  const waters = [...(places.biomeWaters().get(b.slot) ?? [])]
    .map(bySlot)
    .filter((t): t is Territory => !!t)
    .sort((p, q) => p.name.localeCompare(q.name, "pt-BR"));
  const anchor = props.biomeStats.get(b.slot)?.anchor;
  return [
    { label: countries.length > 1 ? "Países" : "País", items: countries.map(territoryOption) },
    {
      label: "Pontos no bioma",
      items: world.pois.filter((p) => places.biomeAt(p.x, p.y) === b.slot).map(poiOption),
    },
    { label: "Biomas vizinhos", items: world.biomes.filter((o) => neighbors.has(o.slot)).map(biomeOption) },
    { label: "Águas que tocam", items: waters.map(territoryOption) },
    ...(anchor
      ? [{ label: "Biomas próximos", items: nearBiomes(props, anchor[0], anchor[1], new Set([b.slot, ...neighbors])) }]
      : []),
  ];
}

/** O "@" na ficha do ponto: onde ele esta e o que ha por perto, com a distancia. */
function poiRelated(props: DetailProps, poi: Poi): MentionGroup[] {
  const { world, places } = props;
  const bySlot = (slot: number) => world.territories.find((t) => t.slot === slot);
  const owner = bySlot(props.poiOwners.get(poi.id) ?? 0);
  const under = places.biomeAt(poi.x, poi.y);
  const biome = world.biomes.find((b) => b.slot === under);
  const km = (x: number, y: number) => formatDistance(places.distanceKm(poi.x, poi.y, x, y));

  const near = world.pois
    .filter((p) => p.id !== poi.id)
    .map((p) => ({ p, d: places.distanceKm(poi.x, poi.y, p.x, p.y) }))
    .sort((a, c) => a.d - c.d)
    .slice(0, NEAR_LIMIT)
    .map(({ p }) => ({ ...poiOption(p), hint: POI_TYPES[p.type].label + " · " + km(p.x, p.y) }));

  // A agua mais perto primeiro (com a distancia); depois as que banham o pais.
  const waters: MentionOption[] = [];
  const seen = new Set<number>();
  const nearest = places.nearestWater(poi.x, poi.y);
  const first = nearest && bySlot(nearest.slot);
  if (nearest && first) {
    const o = territoryOption(first);
    waters.push({ ...o, hint: (o.hint ?? "Água") + " · " + formatDistance(nearest.km) });
    seen.add(first.slot);
  }
  for (const slot of owner ? (props.territoryNeighbors.get(owner.slot) ?? []) : []) {
    const t = bySlot(slot);
    if (t?.kind === "sea" && !seen.has(slot)) {
      waters.push(territoryOption(t));
      seen.add(slot);
    }
  }

  return [
    {
      label: "Onde fica",
      items: [...(owner ? [territoryOption(owner)] : []), ...(biome ? [biomeOption(biome)] : [])],
    },
    { label: "Pontos próximos", items: near },
    { label: "Águas próximas", items: waters },
    { label: "Biomas próximos", items: nearBiomes(props, poi.x, poi.y, new Set([under])) },
  ];
}

/* --------------------------------------------- o que o pais tem dentro */

/** Linha de ficha que leva a outra ficha (o bioma do pais, o pais do bioma). */
export function LinkRow(props: {
  color: string;
  name: string;
  side: string;
  title?: string;
  onClick: () => void;
}) {
  return (
    <li>
      <button className="row" title={props.title} onClick={props.onClick}>
        <span className="dot" style={{ background: props.color }} />
        <span className="row-name">{props.name}</span>
        <span className="muted small">{props.side}</span>
      </button>
    </li>
  );
}

/**
 * Os biomas do pais, lidos da pintura: as areas, da maior para a menor, e a
 * mistura por tipo (para a barra).
 */
function countryBiomes(props: DetailProps, slot: number) {
  const overlap = props.biomeOverlap();
  const rows: { b: BiomeArea; km2: number }[] = [];
  for (const b of props.world.biomes) {
    const km2 = overlap.get(b.slot)?.get(slot);
    if (km2) rows.push({ b, km2 });
  }
  rows.sort((a, c) => c.km2 - a.km2);
  const byType = new Map<BiomeType, number>();
  for (const r of rows) byType.set(r.b.type, (byType.get(r.b.type) ?? 0) + r.km2);
  return {
    rows,
    mix: [...byType],
    land: props.territoryStats.get(slot)?.km2 ?? 0,
  };
}

/**
 * Em que paises a area de bioma cai, e quanto dela em cada um. Uma area
 * automatica fica num pais so (a sugestao corta na fronteira); a pintada a
 * mao pode atravessar varios.
 */
function BiomeCountries(props: DetailProps & { b: BiomeArea }) {
  const inner = props.biomeOverlap().get(props.b.slot);
  const total = props.biomeStats.get(props.b.slot)?.km2 ?? 0;
  const rows = props.world.territories
    .filter((t) => t.kind === "country" && inner?.get(t.slot))
    .map((t) => ({ t, km2: inner!.get(t.slot)! }))
    .sort((a, c) => c.km2 - a.km2);
  const outside = total - rows.reduce((sum, r) => sum + r.km2, 0);
  if (total === 0) return null;

  return (
    <section>
      <h3 className="section-title">
        {rows.length === 1 ? "País" : "Países"}{" "}
        <span className="badge">{rows.length}</span>
      </h3>
      {rows.length === 0 && (
        <p className="muted small">Fora de qualquer país.</p>
      )}
      <ul className="list">
        {rows.map(({ t, km2 }) => (
          <LinkRow
            key={t.slot}
            color={t.color}
            name={t.name}
            side={
              rows.length > 1 || outside / total > 0.001
                ? percent(km2, total)
                : formatKm2(km2)
            }
            title={formatKm2(km2) + " deste bioma"}
            onClick={() => props.nav.go({ kind: "territory", slot: t.slot })}
          />
        ))}
      </ul>
      {rows.length > 0 && outside / total > 0.001 && (
        <p className="muted small">
          {percent(outside, total)} fora de qualquer país.
        </p>
      )}
    </section>
  );
}

/* ------------------------------------------------ as abas da ficha, filtradas */

type TabFilterProps = DetailProps & {
  filter: ListFilter;
  onFilter: (patch: Partial<ListFilter>) => void;
};

/** Filtro de tipo de bioma: um tipo, ou um grupo inteiro ("g:tropical"). So o que existe. */
function biomeTypeField(
  used: Set<BiomeType>,
  value: string,
  onChange: (value: string) => void,
): FilterField | null {
  if (used.size < 2) return null;
  const groups = BIOMES_BY_GROUP.map((g) => ({
    ...g,
    types: g.types.filter((t) => used.has(t)),
  })).filter((g) => g.types.length > 0);
  const groupLabel = BIOME_GROUPS.find((g) => "g:" + g.id === value)?.label;
  return {
    key: "tipo",
    label: "Tipo",
    control: (
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="todos">Todos</option>
        {groups.map((g) => (
          <optgroup key={g.id} label={g.label}>
            {g.types.length > 1 && (
              <option value={"g:" + g.id}>Todos os {g.label.toLowerCase()}</option>
            )}
            {g.types.map((t) => (
              <option key={t} value={t}>
                {BIOMES[t].label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    ),
    active: value !== "todos",
    summary: groupLabel ?? (value in BIOMES ? BIOMES[value as BiomeType].label : ""),
    clear: () => onChange("todos"),
  };
}

function biomeTypeMatch(type: BiomeType, value: string): boolean {
  if (value === "todos") return true;
  return value.startsWith("g:") ? BIOMES[type].group === value.slice(2) : type === value;
}

/** Filtro de tipo de agua (oceano, golfo, lago...), so com o que existe. */
function hydroField(
  used: Set<HydroType | null>,
  value: ListFilter["hydro"],
  onChange: (value: ListFilter["hydro"]) => void,
): FilterField | null {
  if (used.size < 2) return null;
  return {
    key: "hydro",
    label: "Tipo",
    control: (
      <select value={value} onChange={(e) => onChange(e.target.value as ListFilter["hydro"])}>
        <option value="todos">Todos</option>
        {HYDRO_GROUPS.map((g) => {
          const types = HYDRO_TYPES.filter((h) => HYDRO_INFO[h].group === g.group && used.has(h));
          return (
            types.length > 0 && (
              <optgroup key={g.group} label={g.label}>
                {types.map((h) => (
                  <option key={h} value={h}>
                    {HYDRO_INFO[h].label}
                  </option>
                ))}
              </optgroup>
            )
          );
        })}
        {used.has(null) && <option value="sem">Sem tipo</option>}
      </select>
    ),
    active: value !== "todos",
    summary: value === "sem" ? "Sem tipo" : value !== "todos" ? HYDRO_INFO[value].label : "",
    clear: () => onChange("todos"),
  };
}

/** Filtro de tipo de ponto: varios de uma vez (vazio = todos). */
function poiTypesField(
  used: PoiType[],
  value: PoiType[],
  onChange: (value: PoiType[]) => void,
): FilterField | null {
  if (used.length < 2) return null;
  const types = value.filter((t) => used.includes(t));
  return {
    key: "tipo",
    label: "Tipo",
    control: (
      <div className="chips">
        {used.map((t) => (
          <button
            key={t}
            type="button"
            className={"chip" + (types.includes(t) ? " active" : "")}
            aria-pressed={types.includes(t)}
            onClick={() => onChange(types.includes(t) ? types.filter((x) => x !== t) : [...types, t])}
          >
            <span className="dot" style={{ background: POI_TYPES[t].color }} />
            {POI_TYPES[t].label}
          </button>
        ))}
      </div>
    ),
    active: types.length > 0,
    summary: types.map((t) => POI_TYPES[t].label).join(", "),
    clear: () => onChange([]),
  };
}

const present = (fields: (FilterField | null)[]) => fields.filter((f): f is FilterField => f !== null);

/** A aba Biomas da ficha do pais: as areas dentro dele, com busca, tipo e origem. */
function DetailBiomes(props: TabFilterProps & { bio: ReturnType<typeof countryBiomes> }) {
  const { bio, filter: f, onFilter } = props;
  const [sort, setSort] = useSavedSort<AreaSort>("ficha-biomas", AREA_SORTS, "area");
  const needle = fold(f.query);
  const used = new Set(bio.rows.map((r) => r.b.type));
  const hasAuto = bio.rows.some((r) => r.b.auto);
  const origin = hasAuto ? f.origin : "todos";
  const order = new Map(props.world.biomes.map((b, i) => [b.slot, i]));
  const shown = bio.rows.filter(
    ({ b }) =>
      (!needle || fold(b.name).includes(needle) || fold(BIOMES[b.type].label).includes(needle)) &&
      biomeTypeMatch(b.type, f.biomeType) &&
      (origin === "todos" || !!b.auto === (origin === "auto")),
  );
  if (sort === "area") shown.sort((a, c) => c.km2 - a.km2);
  else if (sort === "menor") shown.sort((a, c) => a.km2 - c.km2);
  else if (sort === "nome") shown.sort((a, c) => a.b.name.localeCompare(c.b.name, "pt-BR"));
  else shown.sort((a, c) => order.get(c.b.slot)! - order.get(a.b.slot)!);

  const fields = present([
    biomeTypeField(used, f.biomeType, (biomeType) => onFilter({ biomeType })),
    hasAuto
      ? {
          key: "origem",
          label: "Origem",
          control: (
            <ChipChoice
              value={origin}
              options={[
                { id: "todos", label: "Todos" },
                { id: "manual", label: "Pintados à mão" },
                { id: "auto", label: "Automáticos" },
              ]}
              onChange={(o) => onFilter({ origin: o })}
            />
          ),
          active: origin !== "todos",
          summary: origin === "auto" ? "Automáticos" : "À mão",
          clear: () => onFilter({ origin: "todos" }),
        }
      : null,
  ]);

  if (bio.rows.length === 0) {
    return (
      <p className="muted small">
        Nenhum bioma pintado aqui ainda
        {props.editing ? ": pinte um na aba Biomas, ou aplique a sugestão do Relevo." : "."}
      </p>
    );
  }
  return (
    <>
      <FilterBar
        query={f.query}
        onQuery={(query) => onFilter({ query })}
        queryLabel="Nome ou tipo do bioma"
        fields={fields}
        sort={sort}
        sorts={AREA_SORTS}
        onSort={setSort}
        shown={shown.length}
        total={bio.rows.length}
        noun={["bioma", "biomas"]}
      />
      {shown.length === 0 && <p className="muted small hint">Nada com esses filtros.</p>}
      <ul className="list">
        {shown.map(({ b, km2 }) => (
          <LinkRow
            key={b.slot}
            color={BIOMES[b.type].color}
            name={b.name}
            side={percent(km2, bio.land)}
            title={BIOMES[b.type].label + " · " + formatKm2(km2) + " neste país"}
            onClick={() => props.nav.go({ kind: "biome", slot: b.slot })}
          />
        ))}
      </ul>
    </>
  );
}

type WaterSort = "area" | "nome" | "tipo";
const WATER_SORTS: SortOption<WaterSort>[] = [
  { id: "area", label: "Maior" },
  { id: "nome", label: "A–Z" },
  { id: "tipo", label: "Tipo" },
];

/** Banhado por (pais) ou Liga-se a (agua): as aguas vizinhas, com busca e tipo. */
function DetailWaters(props: TabFilterProps & { kind: "aguas" | "ligacoes"; waters: Territory[] }) {
  const { filter: f, onFilter } = props;
  const [sort, setSort] = useSavedSort<WaterSort>("ficha-aguas", WATER_SORTS, "nome");
  const needle = fold(f.query);
  const used = new Set(props.waters.map((w) => w.hydro ?? null));
  const hydro = f.hydro !== "todos" && !used.has(f.hydro === "sem" ? null : f.hydro) ? "todos" : f.hydro;
  const km2 = (w: Territory) => props.territoryStats.get(w.slot)?.km2 ?? 0;
  const label = (w: Territory) => (w.hydro ? HYDRO_INFO[w.hydro].label : "Água");
  const shown = props.waters.filter(
    (w) =>
      (!needle || fold(w.name).includes(needle) || fold(label(w)).includes(needle)) &&
      (hydro === "todos" || (hydro === "sem" ? !w.hydro : w.hydro === hydro)),
  );
  if (sort === "area") shown.sort((a, c) => km2(c) - km2(a));
  else if (sort === "tipo")
    shown.sort(
      (a, c) =>
        (a.hydro ? HYDRO_TYPES.indexOf(a.hydro) : 99) - (c.hydro ? HYDRO_TYPES.indexOf(c.hydro) : 99) ||
        a.name.localeCompare(c.name, "pt-BR"),
    );
  else shown.sort((a, c) => a.name.localeCompare(c.name, "pt-BR"));

  return (
    <>
      <FilterBar
        query={f.query}
        onQuery={(query) => onFilter({ query })}
        queryLabel="Nome ou tipo da água"
        fields={present([hydroField(used, hydro, (h) => onFilter({ hydro: h }))])}
        sort={sort}
        sorts={WATER_SORTS}
        onSort={setSort}
        shown={shown.length}
        total={props.waters.length}
        noun={["água", "águas"]}
      />
      {shown.length === 0 && <p className="muted small hint">Nada com esses filtros.</p>}
      <ul className="list">
        {shown.map((w) => (
          <LinkRow
            key={w.slot}
            color={w.color}
            name={w.name}
            side={label(w)}
            title={km2(w) ? formatKm2(km2(w)) : undefined}
            onClick={() => props.nav.go({ kind: "territory", slot: w.slot })}
          />
        ))}
      </ul>
    </>
  );
}

type CountrySort = "area" | "nome" | "populoso" | "despovoado";
const COUNTRY_SORTS: SortOption<CountrySort>[] = [
  { id: "nome", label: "A–Z" },
  { id: "area", label: "Maior" },
  { id: "populoso", label: "Mais populoso" },
  { id: "despovoado", label: "Menos populoso" },
];

/** Os paises que uma agua banha (ou as margens dela), com busca e ordem. */
function DetailCountries(props: TabFilterProps & { countries: Territory[] }) {
  const { filter: f, onFilter } = props;
  const [sort, setSort] = useSavedSort<CountrySort>("ficha-paises", COUNTRY_SORTS, "nome");
  const needle = fold(f.query);
  const km2 = (c: Territory) => props.territoryStats.get(c.slot)?.km2 ?? 0;
  const shown = props.countries.filter((c) => !needle || fold(c.name).includes(needle));
  const byPopulation = sort === "populoso" || sort === "despovoado";
  if (byPopulation) sortByPopulation(shown, sort === "populoso");
  else if (sort === "area") shown.sort((a, c) => km2(c) - km2(a));
  else shown.sort((a, c) => a.name.localeCompare(c.name, "pt-BR"));

  if (props.countries.length === 0) return <p className="muted small">Nenhum país encosta nesta água.</p>;
  return (
    <>
      <FilterBar
        query={f.query}
        onQuery={(query) => onFilter({ query })}
        queryLabel="Nome do país"
        sort={sort}
        sorts={COUNTRY_SORTS}
        onSort={setSort}
        shown={shown.length}
        total={props.countries.length}
        noun={["país", "países"]}
      />
      {shown.length === 0 && <p className="muted small hint">Nada com esses filtros.</p>}
      <ul className="list">
        {shown.map((c) => (
          <LinkRow
            key={c.slot}
            color={c.color}
            name={c.name}
            side={
              byPopulation
                ? c.populacao !== undefined
                  ? formatPopulation(c.populacao)
                  : ""
                : km2(c)
                  ? formatKm2(km2(c))
                  : ""
            }
            onClick={() => props.nav.go({ kind: "territory", slot: c.slot })}
          />
        ))}
      </ul>
    </>
  );
}

type DetailPoiSort = "nome" | "tipo" | "recente";
const DETAIL_POI_SORTS: SortOption<DetailPoiSort>[] = [
  { id: "tipo", label: "Tipo" },
  { id: "nome", label: "A–Z" },
  { id: "recente", label: "Recente" },
];

/**
 * Pontos que caem dentro do territorio, lidos da pintura. A capital nao e um
 * campo de texto: e o ponto do tipo capital que estiver dentro das fronteiras,
 * e por isso o pais pode ter varias sem nenhum arranjo especial.
 */
function TerritoryPois(props: TabFilterProps & { inside: Poi[] }) {
  const { inside, filter: f, onFilter } = props;
  const [sort, setSort] = useSavedSort<DetailPoiSort>("ficha-pontos", DETAIL_POI_SORTS, "tipo");
  const capitais = inside.filter((poi) => poi.type === "capital");
  const needle = fold(f.query);
  const used = POI_TYPE_LIST.filter((t) => inside.some((p) => p.type === t));
  const types = f.poiTypes.filter((t) => used.includes(t));
  const order = new Map(props.world.pois.map((p, i) => [p.id, i]));
  const shown = inside.filter(
    (poi) =>
      (!needle || fold(poi.name).includes(needle) || fold(POI_TYPES[poi.type].label).includes(needle)) &&
      (types.length === 0 || types.includes(poi.type)),
  );
  if (sort === "nome") shown.sort((a, c) => a.name.localeCompare(c.name, "pt-BR"));
  else if (sort === "tipo")
    shown.sort(
      (a, c) =>
        POI_TYPE_LIST.indexOf(a.type) - POI_TYPE_LIST.indexOf(c.type) || a.name.localeCompare(c.name, "pt-BR"),
    );
  else shown.sort((a, c) => order.get(c.id)! - order.get(a.id)!);

  return (
    <>
      {capitais.length > 0 && (
        <p className="small capitais">
          {capitais.length > 1 ? "Capitais: " : "Capital: "}
          <strong>{capitais.map((c) => c.name).join(", ")}</strong>
        </p>
      )}

      {inside.length === 0 && (
        <p className="muted small">
          {props.editing
            ? "Nenhum ainda. Escolha um tipo abaixo e clique dentro das fronteiras."
            : "Nenhum ainda."}
        </p>
      )}

      {inside.length > 0 && (
        <FilterBar
          query={f.query}
          onQuery={(query) => onFilter({ query })}
          queryLabel="Nome ou tipo do ponto"
          fields={present([poiTypesField(used, f.poiTypes, (poiTypes) => onFilter({ poiTypes }))])}
          sort={sort}
          sorts={DETAIL_POI_SORTS}
          onSort={setSort}
          shown={shown.length}
          total={inside.length}
          noun={["ponto", "pontos"]}
        />
      )}
      {inside.length > 0 && shown.length === 0 && <p className="muted small hint">Nada com esses filtros.</p>}

      <ul className="list">
        {shown.map((poi) => (
          <li key={poi.id}>
            <button className="row" onClick={() => props.nav.go({ kind: "poi", id: poi.id })}>
              <span className="dot" style={{ background: POI_TYPES[poi.type].color }} />
              <span className="row-name">{poi.name}</span>
              <span className="muted small">{POI_TYPES[poi.type].label}</span>
            </button>
          </li>
        ))}
      </ul>

      {props.editing && (
        <div className="chips chips--add">
          {POI_TYPE_LIST.map((type) => (
            <button
              key={type}
              className={"chip" + (props.placingPoi === type ? " active" : "")}
              title={"Adicionar " + POI_TYPES[type].label.toLowerCase()}
              onClick={() => props.onPlacingPoi(props.placingPoi === type ? null : type)}
            >
              <span className="dot" style={{ background: POI_TYPES[type].color }} />+ {POI_TYPES[type].label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** O nome no alto da ficha: campo editando, titulo visualizando. */
export function Title({
  editing,
  value,
  onChange,
}: {
  editing: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  if (!editing) return <h2 className="title-text">{value}</h2>;
  return (
    <input
      className="title-input"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/**
 * A historia (ou descricao) na ficha em leitura: duas linhas e um "ver mais"
 * no fim da segunda. Aberta, o texto inteiro ocupa o espaco das abas.
 */
function Story({
  label,
  text,
  env,
  onGo,
  open,
  onOpen,
}: {
  label: string;
  text?: string;
  env: MentionEnv;
  onGo: (target: Target) => void;
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [overflows, setOverflows] = useState(false);

  // So mostra o "ver mais" se o texto passa mesmo das duas linhas.
  useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [text, open]);

  if (!text?.trim()) return null;
  return (
    <div className={"field story" + (open ? " story--open" : "")}>
      <label>{label}</label>
      <p ref={ref} className="field-text story-text">
        <MentionText text={text} env={env} onGo={onGo} />
        {open && (
          <>
            {" "}
            <button className="story-more story-more--inline" onClick={() => onOpen(false)}>
              ver menos
            </button>
          </>
        )}
      </p>
      {!open && overflows && (
        <button className="story-more" onClick={() => onOpen(true)}>
          … ver mais
        </button>
      )}
    </div>
  );
}

/**
 * A populacao: numero no app, texto no banco. O campo mostra sempre o numero
 * com pontos; digitar no meio mantem o cursor no mesmo digito.
 */
function PopulationField({
  value,
  onChange,
}: {
  value?: number;
  onChange: (value: number | undefined) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  // Quantos digitos ficam a direita do cursor depois da edicao.
  const caret = useRef<number | null>(null);
  const shown = value === undefined ? "" : formatPopulationExact(value);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || caret.current === null || document.activeElement !== el) return;
    let right = caret.current;
    let pos = el.value.length;
    while (pos > 0 && right > 0) {
      pos--;
      if (/\d/.test(el.value[pos])) right--;
    }
    el.setSelectionRange(pos, pos);
    caret.current = null;
  });

  return (
    <div className="field">
      <label>População</label>
      <input
        ref={ref}
        inputMode="numeric"
        placeholder="habitantes"
        value={shown}
        onChange={(e) => {
          const text = e.target.value;
          const at = e.target.selectionStart ?? text.length;
          caret.current = text.slice(at).replace(/\D/g, "").length;
          onChange(parsePopulation(text));
        }}
      />
    </div>
  );
}

function Field({
  editing,
  label,
  value,
  multiline,
  onChange,
}: {
  editing: boolean;
  label: string;
  value?: string;
  multiline?: boolean;
  onChange: (value: string) => void;
}) {
  // Visualizando, so aparece o que foi preenchido. O texto longo fica em
  // poucas linhas (a ficha tem as abas embaixo); clicar abre o resto.
  const [whole, setWhole] = useState(false);
  if (!editing) {
    if (!value?.trim()) return null;
    const long = multiline && value.length > 180;
    return (
      <div className="field">
        <label>{label}</label>
        <p
          className={"field-text" + (long && !whole ? " field-text--clamp" : "")}
          title={long ? (whole ? "Clique para recolher" : "Clique para ler tudo") : undefined}
          onClick={long ? () => setWhole(!whole) : undefined}
        >
          {value}
        </p>
      </div>
    );
  }
  return (
    <div className="field">
      <label>{label}</label>
      {multiline ? (
        <textarea
          rows={4}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input value={value ?? ""} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

/**
 * O tipo do mar (golfo, lago...) e o nome automatico. A deteccao propoe; o
 * usuario escolhe por cima, e pode voltar ao automatico.
 */
function HydroEditor(props: SidebarProps & { sea: Territory }) {
  const t = props.sea;
  const guess = props.hydroGuess.get(t.slot);
  const auto = t.autoHydro !== false;
  const taken = () =>
    new Set(props.world.territories.map((x) => x.name.toLowerCase()));
  const withName = (hydro: HydroType): Partial<Territory> =>
    t.autoName ? { name: renameForType(t.name, hydro) ?? t.name } : {};
  return (
    <div className="hydro-row">
      <select
        value={t.hydro ?? ""}
        aria-label="Tipo de corpo d'água"
        title={t.hydro ? HYDRO_INFO[t.hydro].hint : undefined}
        onChange={(e) => {
          const hydro = e.target.value as HydroType;
          props.onUpdateTerritory(t.slot, {
            hydro,
            autoHydro: false,
            ...withName(hydro),
          });
        }}
      >
        {!t.hydro && <option value="">Tipo: a detectar</option>}
        {HYDRO_GROUPS.map(({ group, label }) => (
          <optgroup key={group} label={label}>
            {HYDRO_TYPES.filter((h) => HYDRO_INFO[h].group === group).map(
              (h) => (
                <option key={h} value={h}>
                  {HYDRO_INFO[h].label}
                </option>
              ),
            )}
          </optgroup>
        ))}
      </select>
      {auto ? (
        <span
          className="badge"
          title={
            guess ? guess.reasons.join(" · ") : "Pinte o mar para detectar"
          }
        >
          automático
        </span>
      ) : (
        <button
          className="chip"
          title={
            guess
              ? "A detecção acha: " + HYDRO_INFO[guess.hydro].label
              : "Volta a seguir a forma pintada"
          }
          onClick={() =>
            props.onUpdateTerritory(t.slot, {
              autoHydro: true,
              ...(guess
                ? { hydro: guess.hydro, ...withName(guess.hydro) }
                : {}),
            })
          }
        >
          redetectar
        </button>
      )}
      {t.autoName !== true && t.hydro && (
        <button
          className="chip"
          title="Inventa um nome para este tipo e volta a acompanhar o tipo"
          onClick={() =>
            props.onUpdateTerritory(t.slot, {
              autoName: true,
              name: inventName(t.hydro!, taken()),
            })
          }
        >
          nome automático
        </button>
      )}
      {auto && guess && (
        <p className="muted small hydro-why">{guess.reasons.join(" · ")}</p>
      )}
    </div>
  );
}
