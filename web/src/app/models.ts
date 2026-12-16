/** Datos generados por scripts/sync-garage.mjs (web/public/data/garage.json). */
export type Origin = 'JDM' | 'EURO' | 'USA' | 'KDM' | 'OTROS';

export interface Photo {
  /** Ruta base: se le añade "-640.webp", "-1400.webp", etc. */
  src: string;
  w: number;
  h: number;
  color: string;
  /** URLs ya resueltas (fotos subidas desde una cuenta). Si no hay, se usa src + tamaño. */
  urls?: Record<PhotoSize, string>;
}

export type PhotoSize = 640 | 1400;

export interface Car {
  publicCarId?: string;
  id: string;
  owner: string;
  alias: string;
  brand: string;
  model: string;
  origin: Origin;
  /** País donde se fabrica el modelo (decide la etiqueta de origen). */
  madeIn: string;
  /** Fábrica del modelo y curiosidades (data/modelos.json). */
  /** Papel en la comunidad (Fundador, Desarrollador web…), desde los overrides. */
  role?: string;
  factory?: string;
  facts?: string[];
  /** Ficha técnica general del modelo (generación, carrocería, tracción…). */
  tech?: { k: string; v: string }[];
  /** Nombre con el que se buscan vídeos y manuales del modelo. */
  search?: string;
  /** Ficha técnica completa de una versión de referencia (data/fichas.json). */
  spec?: { version: string; source: string; note?: string; sections: { title: string; rows: { k: string; v: string }[] }[] };
  /** Enlaces útiles elegidos a mano (data/modelos.json). */
  resources?: { titulo: string; url: string; tipo?: 'video' | 'manual' | 'web' }[];
  type: 'coche' | 'moto';
  year: number | null;
  engine: string;
  cv: number | null;
  cvApprox: boolean;
  powerText: string;
  stock: boolean | null;
  mods: string[];
  modsText: string;
  instagram: string[];
  tiktok: string[];
  joined: string;
  photos: Photo[];
}

export interface GarageData {
  updated: string;
  lastEntry: string | null;
  count: number;
  cars: Car[];
}

export const ORIGIN_LABEL: Record<Origin, string> = { JDM: 'JDM', EURO: 'Europa', USA: 'USA', KDM: 'Corea', OTROS: 'Otros' };

export const fold = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const parseDay = (iso: string) => new Date(`${iso}T12:00:00`);
export const numberFmt = new Intl.NumberFormat('es-ES');
export const dateFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
export const cvText = (c: Car) => (c.cv ? `${c.cvApprox ? '~' : ''}${numberFmt.format(c.cv)}` : '');
export const photoUrl = (p: Photo, size: PhotoSize) => p.urls?.[size] ?? `${p.src}-${size}.webp`;
export const srcset = (p: Photo) => `${photoUrl(p, 640)} 640w, ${photoUrl(p, 1400)} 1400w`;
