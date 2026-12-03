import type { Car, Origin } from './models';

/**
 * Catálogo de versiones (web/public/data/catalogo.json, generado por
 * `npm run catalog`). Se descarga solo cuando hace falta: al abrir "Mi garaje"
 * o cuando hay coches de cuentas que mostrar en El Garaje.
 */
export interface CatalogVersion {
  id: string;
  brand: string;
  model: string;
  version: string;
  type: 'coche' | 'moto';
  engine: string;
  cv: number | null;
  madeIn: string;
  origin: Origin;
  factory: string;
  facts: string[];
  tech: { k: string; v: string }[];
  search: string;
  resources: NonNullable<Car['resources']>;
  spec?: Car['spec'];
}

interface Rule {
  marca: string;
  modelo: string;
  desde?: number | null;
  hasta?: number | null;
  fabrica?: string;
  curiosidades?: string[];
  busqueda?: string;
  tecnica?: Record<string, string>;
  recursos?: NonNullable<Car['resources']>;
}

interface CatalogData {
  versions: CatalogVersion[];
  brands: Record<string, string>;
  modelCountry: [string, string, string, number | null, number | null][];
  countryOrigin: Record<string, Origin>;
  europe: string[];
  rules: Rule[];
}

const TECH_ORDER = ['Generación', 'Carrocería', 'Tipo', 'Tracción', 'Transmisión final', 'Cambio', 'Combustible'];
const techRank = (k: string) => (TECH_ORDER.includes(k) ? TECH_ORDER.indexOf(k) : TECH_ORDER.length);
const DIESEL_RE = /tdi|hdi|cdi|crdi|dci|sdi|crd|di[eé]sel|\b(b47|n47|m57|om6\d\d)|\b\d{2,3}[cx]?d\b/;
const norm = (s = '') => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export class Catalog {
  readonly versions: CatalogVersion[];
  readonly brands: string[];
  private readonly byId: Map<string, CatalogVersion>;
  private readonly modelCountry: [string, RegExp, string, number | null, number | null][];
  private readonly rules: (Rule & { re: RegExp })[];
  private readonly europe: Set<string>;

  constructor(private readonly data: CatalogData) {
    this.versions = data.versions;
    this.byId = new Map(data.versions.map((v) => [v.id, v]));
    this.brands = Object.keys(data.brands).sort((a, b) => a.localeCompare(b, 'es'));
    this.modelCountry = data.modelCountry.map(([b, src, c, f, t]) => [b, new RegExp(src), c, f, t]);
    this.rules = data.rules.map((r) => ({ ...r, re: new RegExp(r.modelo) }));
    this.europe = new Set(data.europe);
  }

  get(id: string | null | undefined) {
    return id ? this.byId.get(id) ?? null : null;
  }

  /** Búsqueda por palabras sobre marca, modelo y versión. */
  search(q: string, limit = 8) {
    const terms = norm(q).split(' ').filter(Boolean);
    if (!terms.length) return [];
    return this.versions.filter((v) => {
      const text = norm(`${v.brand} ${v.model} ${v.version}`);
      return terms.every((t) => text.includes(t));
    }).slice(0, limit);
  }

  /** País de fabricación y etiqueta de origen (mismas reglas que npm run sync). */
  madeIn(brand: string, model = '', engine = '', year: number | null = null): { madeIn: string; origin: Origin } {
    const text = norm(`${model} ${engine}`);
    const rule = this.modelCountry.find(([b, re, , from, to]) =>
      b === brand && re.test(text) && (from == null || (year ?? from) >= from) && (to == null || (year ?? to) <= to));
    const country = rule?.[2] ?? this.data.brands[brand] ?? '';
    const first = country.split(' / ')[0];
    const origin: Origin = this.data.countryOrigin[first] || (this.europe.has(first) ? 'EURO' : 'OTROS');
    return { madeIn: country, origin: country ? origin : 'OTROS' };
  }

  /** Fábrica, curiosidades y datos del modelo (data/modelos.json). */
  trivia(c: { brand: string; model: string; engine: string; year: number | null; type: string }) {
    const text = norm(`${c.model} ${c.engine}`);
    const hits = this.rules.filter((r) => r.marca === c.brand && r.re.test(text)
      && (r.desde == null || (c.year ?? r.desde) >= r.desde) && (r.hasta == null || (c.year ?? r.hasta) <= r.hasta));
    const tech: Record<string, string> = {};
    for (const r of hits) for (const [k, v] of Object.entries(r.tecnica || {})) tech[k] ??= v;
    if (!tech['Combustible'] && c.type !== 'moto' && DIESEL_RE.test(`${c.model} ${c.engine}`.toLowerCase())) tech['Combustible'] = 'Diésel';
    const seen = new Set<string>();
    return {
      factory: hits.find((r) => r.fabrica)?.fabrica ?? '',
      facts: [...new Set(hits.flatMap((r) => r.curiosidades || []))],
      tech: Object.entries(tech).map(([k, v]) => ({ k, v })).sort((x, y) => techRank(x.k) - techRank(y.k)),
      search: hits.find((r) => r.busqueda)?.busqueda ?? `${c.brand} ${c.model}`.trim(),
      resources: hits.flatMap((r) => r.recursos || []).filter((x) => x?.url && !seen.has(x.url) && !!seen.add(x.url)),
    };
  }
}

let loading: Promise<Catalog> | null = null;

export function loadCatalog(): Promise<Catalog> {
  loading ??= fetch('data/catalogo.json')
    .then((r) => {
      if (!r.ok) throw new Error(`catálogo: HTTP ${r.status}`);
      return r.json() as Promise<CatalogData>;
    })
    .then((d) => new Catalog(d))
    .catch((e) => {
      loading = null;
      throw e;
    });
  return loading;
}
