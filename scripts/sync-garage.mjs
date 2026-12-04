#!/usr/bin/env node
/**
 * TOUGE SPIRIT · Sincronización de THE GARAGE
 * ------------------------------------------------------------
 * Lee una exportación del chat de WhatsApp "EL GARAJE" (el .zip que
 * genera WhatsApp con "Exportar chat > Incluir archivos", o la carpeta
 * ya descomprimida), interpreta las fichas de cada coche y genera:
 *
 *   web/public/data/garage.json → datos que carga la web (Angular)
 *   web/public/img/garage/*       → fotos AVIF + WebP (640 y 1400 px) con las matrículas difuminadas
 *
 * Uso:
 *   npm run sync                       (busca la exportación más reciente en ./Docs)
 *   npm run sync -- "ruta/al/chat.zip"
 *   npm run sync -- "ruta/a/la/carpeta"
 *
 * Correcciones manuales (ocultar un coche, arreglar un modelo, elegir
 * portada…) en data/garage.overrides.json. Los números de teléfono NUNCA
 * se escriben en la salida: solo se usan en memoria para agrupar mensajes.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';
import AdmZip from 'adm-zip';
import { loadPlates, coverPlates } from './lib/plates.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DATA = path.join(ROOT, 'web', 'public', 'data');
const OUT_IMG = path.join(ROOT, 'web', 'public', 'img', 'garage');
const OVERRIDES_FILE = path.join(ROOT, 'data', 'garage.overrides.json');
const IMG_SIZES = [360, 640, 1400];
const IMAGE_RE = /\.(jpe?g|png|webp|heic)$/i;

/* ------------------------------------------------------------------ */
/* 1. Localizar y leer la exportación                                  */
/* ------------------------------------------------------------------ */

export function findDefaultSource() {
  const candidates = [];
  for (const dir of [path.join(ROOT, 'Docs'), ROOT]) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (!/garaje|garage/i.test(name)) continue;
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      if (stat.isDirectory() || /\.zip$/i.test(name)) candidates.push({ full, mtime: stat.mtimeMs, dir: stat.isDirectory() });
    }
  }
  // Prioriza el zip (es lo que entrega WhatsApp) y, a igualdad, el más reciente.
  candidates.sort((a, b) => (a.dir - b.dir) || (b.mtime - a.mtime));
  return candidates[0]?.full;
}

/** Devuelve { text, images: Map<basename, () => Buffer> } sin extraer nada a disco. */
export function openExport(src) {
  const images = new Map();
  let text = null;
  if (fs.statSync(src).isDirectory()) {
    for (const name of fs.readdirSync(src)) {
      const full = path.join(src, name);
      if (/\.txt$/i.test(name) && !text) text = fs.readFileSync(full, 'utf8');
      else if (IMAGE_RE.test(name)) images.set(name, () => fs.readFileSync(full));
    }
  } else {
    const zip = new AdmZip(src);
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const base = path.basename(entry.entryName);
      if (/\.txt$/i.test(base) && !text) text = entry.getData().toString('utf8');
      else if (IMAGE_RE.test(base)) images.set(base, () => entry.getData());
    }
  }
  if (!text) throw new Error(`No se encontró el .txt del chat en: ${src}`);
  return { text, images };
}

/* ------------------------------------------------------------------ */
/* 2. Parser de mensajes de WhatsApp (Android e iOS, ES/EN)            */
/* ------------------------------------------------------------------ */

const INVISIBLE = /[‎‏‪-‮⁦-⁩﻿]/g;
const ANDROID_LINE = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4}),? (\d{1,2}):(\d{2})(?::\d{2})?\s*(?:[ap]\.?\s?m\.?)?\s+-\s+(.*)$/i;
const IOS_LINE = /^\[(\d{1,2})\/(\d{1,2})\/(\d{2,4}),? (\d{1,2}):(\d{2})(?::\d{2})?\s*(?:[ap]\.?\s?m\.?)?\]\s+(.*)$/i;
const ATTACH_RE = [
  /([\w.-]+\.(?:jpe?g|png|webp|heic))\s*\((?:archivo adjunto|file attached)\)/i,
  /<(?:adjunto|attached):\s*([\w.-]+\.(?:jpe?g|png|webp|heic))>/i,
];
const OMITTED_RE = /<(?:multimedia omitido|media omitted)>|imagen omitida|image omitted/i;
const REMOVED_RE = /^(.+?)\s+(?:quitó a|eliminó a|removed)\s+(.+?)\.?$/i;
const LEFT_RE = /^(.+?)\s+(?:salió|left)\.?$/i;
const JOINED_RE = /^(.+?)\s+se unió|^(.+?)\s+joined|añadió a\s+(.+?)\.?$|^Se añadió a\s+(.+?)\.?$/i;

function parseMessages(text) {
  const lines = text.replace(INVISIBLE, '').split(/\r?\n/);
  const messages = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(ANDROID_LINE) || line.match(IOS_LINE);
    if (m) {
      const [, d, mo, y, h, mi, rest] = m;
      const year = y.length === 2 ? 2000 + Number(y) : Number(y);
      const date = new Date(Date.UTC(year, Number(mo) - 1, Number(d), Number(h), Number(mi)));
      const sep = rest.indexOf(': ');
      cur = sep > 0 && !/^(?:Cambió|Se añadió|Your security|Messages and calls)/i.test(rest)
        ? { date, sender: rest.slice(0, sep).trim(), body: rest.slice(sep + 2), system: false }
        : { date, sender: null, body: rest, system: true };
      messages.push(cur);
    } else if (cur) {
      cur.body += '\n' + line;
    }
  }
  return messages;
}

/* ------------------------------------------------------------------ */
/* 3. Interpretación de la plantilla del garaje                       */
/* ------------------------------------------------------------------ */

const FIELD_LABELS = [
  ['owner', /^(?:due[ñn]o|propietario|owner|apodo|piloto)\b/i],
  ['brand', /^(?:marca|brand|make)\b/i],
  ['model', /^(?:modelo|model)\b/i],
  ['year', /^(?:a[ñn]o|year)\b/i],
  ['engine', /^(?:motor|engine)\b/i],
  ['power', /^(?:potencia|power|cv)\b/i],
  ['mods', /^(?:modificaciones|mods|modifications)\b/i],
  ['tiktok', /^tik\s*tok\b/i],
  ['instagram', /^(?:instagram|insta|ig)\b/i],
];
const POSITIONAL = ['owner', 'brand', 'model', 'year', 'engine', 'power', 'mods', 'instagram'];

function matchLabel(line) {
  // Quita viñetas ("↳", "•", "-", "L,") y separa "Etiqueta: valor".
  const clean = line.replace(/^[\s↳➜→•·*\-–—>]+/, '');
  for (const candidate of [clean, clean.replace(/^L,?\s+/, '')]) {
    const m = candidate.match(/^([^:]{1,40}?)\s*:\s*(.*)$/);
    if (!m) continue;
    for (const [field, re] of FIELD_LABELS) if (re.test(m[1].trim())) return { field, value: m[2].trim() };
  }
  return null;
}

function parseTemplate(body) {
  const fields = {};
  const free = [];
  let last = null;
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (ATTACH_RE.some((re) => re.test(line)) || OMITTED_RE.test(line)) continue;
    const hit = matchLabel(line);
    if (hit) {
      fields[hit.field] = hit.value;
      last = hit.field;
    } else if (last) {
      fields[last] = `${fields[last]} ${line}`.trim(); // continuación (p. ej. enlace en la línea siguiente)
    } else {
      free.push(line);
    }
  }
  // Ficha sin etiquetas, solo valores en el orden de la plantilla.
  if (Object.keys(fields).length === 0 && free.length >= 6) {
    free.slice(0, POSITIONAL.length).forEach((v, i) => (fields[POSITIONAL[i]] = v));
  }
  return fields;
}

/* ------------------------------------------------------------------ */
/* 4. Normalización                                                    */
/* ------------------------------------------------------------------ */

const BRANDS = [
  // [nombre a mostrar, origen, alias…]
  ['Toyota', 'JDM', 'toyota'], ['Lexus', 'JDM', 'lexus'], ['Mazda', 'JDM', 'mazda', 'eunos'],
  ['Honda', 'JDM', 'honda'], ['Nissan', 'JDM', 'nissan'], ['Subaru', 'JDM', 'subaru'],
  ['Mitsubishi', 'JDM', 'mitsubishi'], ['Suzuki', 'JDM', 'suzuki'], ['Infiniti', 'JDM', 'infiniti'],
  ['Yamaha', 'JDM', 'yamaha'], ['Kawasaki', 'JDM', 'kawasaki'],
  ['Hyundai', 'KDM', 'hyundai', 'hyndai', 'hiunday'], ['Kia', 'KDM', 'kia'],
  ['BMW', 'EURO', 'bmw'], ['Mercedes-Benz', 'EURO', 'mercedes', 'mercedes-benz', 'benz'],
  ['Audi', 'EURO', 'audi'], ['Volkswagen', 'EURO', 'volkswagen', 'wolkswagen', 'vw'],
  ['SEAT', 'EURO', 'seat'], ['Cupra', 'EURO', 'cupra'], ['Škoda', 'EURO', 'skoda', 'škoda'],
  ['Renault', 'EURO', 'renault'], ['Citroën', 'EURO', 'citroen', 'citroën'], ['Peugeot', 'EURO', 'peugeot'],
  ['Opel', 'EURO', 'opel'], ['Volvo', 'EURO', 'volvo'], ['Porsche', 'EURO', 'porsche'],
  ['Alfa Romeo', 'EURO', 'alfa', 'alfa romeo'], ['Fiat', 'EURO', 'fiat'], ['Abarth', 'EURO', 'abarth'],
  ['MINI', 'EURO', 'mini'], ['McLaren', 'EURO', 'mclaren'], ['Lotus', 'EURO', 'lotus'],
  ['Tiger', 'EURO', 'tiger'], ['Dacia', 'EURO', 'dacia'], ['Ducati', 'EURO', 'ducati'], ['KTM', 'EURO', 'ktm'],
  ['Ford', 'USA', 'ford'], ['Jeep', 'USA', 'jeep'], ['Chevrolet', 'USA', 'chevrolet'], ['Dodge', 'USA', 'dodge'],
  ['Tesla', 'USA', 'tesla'], ['Cadillac', 'USA', 'cadillac'],
];
// Cuando alguien escribe el modelo en el campo "Marca".
const MODEL_ALIASES = {
  golf: 'Volkswagen', polo: 'Volkswagen', scirocco: 'Volkswagen', megane: 'Renault', mégane: 'Renault',
  clio: 'Renault', corsa: 'Opel', fiesta: 'Ford', focus: 'Ford', mustang: 'Ford', civic: 'Honda', ibiza: 'SEAT', leon: 'SEAT', león: 'SEAT',
};
const MOTO_BRANDS = new Set(['Yamaha', 'Kawasaki', 'Ducati', 'KTM']);
const UPPER_TOKENS = new Set(['gti', 'gt', 'gts', 'rs', 'st', 'vts', 'tdi', 'tsi', 'tfsi', 'crdi', 'hdi', 'cdi', 'sdi', 'nb', 'nd', 'na', 'nc', 'gr', 'wj', 'ek', 'amg', 'ii', 'iii', 'iv', 'vi', 'm', 'jdm', 'srt', 'sti', 'wrx', 'evo', 'gsi', 'opc', 'fr', 'cupra', 'r', 'cv']);

/*
 * País de fabricación. La etiqueta de origen (JDM, Europa, USA, Corea) va
 * según dónde se fabrica el MODELO vendido en España, no según la marca:
 * un Toyota Yaris hecho en Francia es "Europa"; un GR Yaris, "JDM".
 * Primero se buscan reglas por modelo (en orden: gana la primera) y, si
 * ninguna encaja, el país de la marca. Se puede corregir por coche con
 * "madeIn" en data/garage.overrides.json.
 */
export const BRAND_COUNTRY = {
  Toyota: 'Japón', Lexus: 'Japón', Mazda: 'Japón', Honda: 'Japón', Nissan: 'Japón', Subaru: 'Japón',
  Mitsubishi: 'Japón', Suzuki: 'Japón', Infiniti: 'Japón', Yamaha: 'Japón', Kawasaki: 'Japón',
  Hyundai: 'Corea del Sur', Kia: 'Corea del Sur',
  BMW: 'Alemania', 'Mercedes-Benz': 'Alemania', Audi: 'Alemania', Volkswagen: 'Alemania', Porsche: 'Alemania',
  Opel: 'Alemania', SEAT: 'España', Cupra: 'España', Škoda: 'Chequia', Renault: 'Francia', Citroën: 'Francia',
  Peugeot: 'Francia', Volvo: 'Suecia', 'Alfa Romeo': 'Italia', Fiat: 'Italia', Abarth: 'Italia', Ducati: 'Italia',
  MINI: 'Reino Unido', McLaren: 'Reino Unido', Lotus: 'Reino Unido', Tiger: 'Reino Unido', Dacia: 'Rumanía',
  KTM: 'Austria', Ford: 'Estados Unidos', Jeep: 'Estados Unidos', Chevrolet: 'Estados Unidos', Dodge: 'Estados Unidos',
  Tesla: 'Estados Unidos', Cadillac: 'Estados Unidos',
};
// [marca, patrón sobre "modelo motor" normalizado, país, (año desde), (año hasta)]
export const MODEL_COUNTRY = [
  ['Toyota', /\bgr yaris\b/, 'Japón'],
  ['Toyota', /\byaris\b/, 'Francia'], // Valenciennes (TMMF) fabrica el Yaris europeo desde 2001
  ['Toyota', /\baygo\b/, 'Chequia'],
  ['Toyota', /\bc ?hr\b/, 'Turquía'],
  ['Nissan', /\b(juke|qashqai)\b/, 'Reino Unido'], // Sunderland
  ['Honda', /\bcivic\b.*\b(fk\d*|fn\d*|ep\d*)\b/, 'Reino Unido'], // Civic hatchback de Swindon (2001-2021)
  ['Mazda', /^2\b.*\bhybrid\b/, 'Francia'], // Mazda2 Hybrid = Yaris de Valenciennes
  ['Hyundai', /\b(i30|ix35|ix20|tucson)\b/, 'Chequia'], // Nošovice
  ['Hyundai', /\b(i20|i10)\b/, 'Turquía'], // İzmit
  ['Kia', /\b(ceed|cee d|xceed|proceed|sportage|venga)\b/, 'Eslovaquia'], // Žilina
  ['Ford', /\bmustang\b/, 'Estados Unidos'],
  ['Ford', /\bfocus\b/, 'Alemania'], // Saarlouis
  ['Ford', /\bfiesta\b/, 'Alemania / España', null, 2008], // Colonia y Almussafes
  ['Ford', /\bfiesta\b/, 'Alemania'],
  ['Ford', /\bkuga\b/, 'España', 2013],
  ['Ford', /\bpuma\b/, 'Rumanía', 2019],
  ['Ford', /./, 'Alemania'], // los Ford europeos se fabrican en Europa
  ['Jeep', /\bgrand cherokee\b/, 'Austria', null, 2004], // Magna Steyr (Graz) para Europa
  ['Jeep', /\b(renegade|compass)\b/, 'Italia', 2017],
  ['Chevrolet', /\b(aveo|cruze|spark|kalos|lacetti|captiva|matiz)\b/, 'Corea del Sur'],
  ['Volkswagen', /\bpolo\b/, 'España'], // Landaben (Pamplona)
  ['Volkswagen', /\b(scirocco|t roc|sharan)\b/, 'Portugal'], // Palmela
  ['Volkswagen', /\bup\b/, 'Eslovaquia'],
  ['Renault', /\bmegane\b/, 'España'], // Palencia
  ['Renault', /\bclio\b/, 'Francia / Turquía'],
  ['Citroën', /\bsaxo\b/, 'Francia / España'],
  ['Opel', /\bcorsa\b/, 'España / Alemania', null, 2019], // Figueruelas y Eisenach
  ['Volvo', /\b(s40|v50|c30|v40)\b/, 'Bélgica', 2004], // Gante
  ['Fiat', /\b500\b/, 'Polonia', 2007, 2023], ['Abarth', /\b(500|595|695)\b/, 'Polonia', 2008, 2023],
];
/* Fábrica y curiosidades de cada modelo: data/modelos.json (editable). */
const MODELS_FILE = path.join(ROOT, 'data', 'modelos.json');
export function loadModelRules() {
  if (!fs.existsSync(MODELS_FILE)) return [];
  return (JSON.parse(fs.readFileSync(MODELS_FILE, 'utf8')).reglas || []).map((r) => ({ ...r, re: new RegExp(r.modelo) }));
}
export function trivia(rules, c) {
  const text = norm(`${c.model} ${c.engine}`);
  const hits = rules.filter((r) => r.marca === c.brand && r.re.test(text)
    && (r.desde == null || (c.year ?? r.desde) >= r.desde) && (r.hasta == null || (c.year ?? r.hasta) <= r.hasta));
  const tech = {};
  for (const r of hits) for (const [k, v] of Object.entries(r.tecnica || {})) tech[k] ??= v;
  if (!tech.Combustible && c.type !== 'moto' && DIESEL_RE.test(`${c.model} ${c.engine}`.toLowerCase())) tech.Combustible = 'Diésel';
  const seen = new Set();
  return {
    factory: hits.find((r) => r.fabrica)?.fabrica ?? '',
    facts: [...new Set(hits.flatMap((r) => r.curiosidades || []))],
    tech: Object.entries(tech).map(([k, v]) => ({ k, v })).sort((x, y) => techRank(x.k) - techRank(y.k)),
    search: hits.find((r) => r.busqueda)?.busqueda ?? `${c.brand} ${c.model}`.trim(),
    resources: hits.flatMap((r) => r.recursos || []).filter((x) => x?.url && !seen.has(x.url) && seen.add(x.url)),
  };
}
const TECH_ORDER = ['Generación', 'Carrocería', 'Tipo', 'Tracción', 'Transmisión final', 'Cambio', 'Combustible'];
const techRank = (k) => (TECH_ORDER.includes(k) ? TECH_ORDER.indexOf(k) : TECH_ORDER.length);
// Motores diésel por su nombre (TDI, HDi, CDI, CRDi, dCi, SDI, CRD…) o por la "d" de BMW (118d, 330cd, 20d…).
const DIESEL_RE = /tdi|hdi|cdi|crdi|dci|sdi|crd|di[eé]sel|\b(b47|n47|m57|om6\d\d)|\b\d{2,3}[cx]?d\b/;

const SPECS_FILE = path.join(ROOT, "data", "fichas.json");
const SPEC_SECTIONS = ["Motor", "Transmisión", "Prestaciones y consumo", "Dimensiones y peso", "Chasis"];
export function loadSpecs() {
  const map = new Map();
  if (!fs.existsSync(SPECS_FILE)) return map;
  for (const f of JSON.parse(fs.readFileSync(SPECS_FILE, "utf8")).fichas || []) {
    const sections = SPEC_SECTIONS.filter((s) => f[s] && Object.keys(f[s]).length)
      .map((s) => ({ title: s, rows: Object.entries(f[s]).map(([k, v]) => ({ k, v: String(v) })) }));
    const spec = { version: f.version, source: f.fuente, ...(f.nota ? { note: f.nota } : {}), sections };
    for (const id of f.coches || []) map.set(id, spec);
  }
  return map;
}

export const COUNTRY_ORIGIN = { 'Japón': 'JDM', 'Corea del Sur': 'KDM', 'Estados Unidos': 'USA' };
export const EUROPE = new Set(['Alemania', 'España', 'Francia', 'Italia', 'Reino Unido', 'Portugal', 'Bélgica', 'Países Bajos', 'Suecia',
  'Chequia', 'Eslovaquia', 'Polonia', 'Rumanía', 'Austria', 'Hungría', 'Eslovenia', 'Turquía']);

export function originOf(country = '') {
  const first = country.split(' / ')[0];
  return COUNTRY_ORIGIN[first] || (EUROPE.has(first) ? 'EURO' : 'OTROS');
}

export function madeIn(brand, model = '', engine = '', year = null) {
  const text = norm(`${model} ${engine}`);
  const rule = MODEL_COUNTRY.find(([b, re, , from, to]) =>
    b === brand && re.test(text) && (from == null || (year ?? from) >= from) && (to == null || (year ?? to) <= to));
  const country = rule?.[2] ?? BRAND_COUNTRY[brand] ?? '';
  return { madeIn: country, origin: country ? originOf(country) : 'OTROS' };
}

export const norm = (s = '') => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function resolveBrand(rawBrand = '', rawModel = '') {
  const b = norm(rawBrand);
  let brand = null;
  let extra = '';
  for (const [name, origin, ...aliases] of BRANDS) {
    const alias = aliases.find((a) => b === a || b.startsWith(a + ' ') || b.endsWith(' ' + a));
    if (alias) {
      brand = { name, origin };
      extra = rawBrand.includes('/') ? '' : rawBrand.trim().replace(new RegExp(alias.replace(/[-]/g, '.'), 'i'), '').trim();
      break;
    }
  }
  if (!brand) {
    const word = b.split(' ')[0];
    if (MODEL_ALIASES[word]) {
      const name = MODEL_ALIASES[word];
      brand = { name, origin: BRANDS.find((x) => x[0] === name)[1] };
      extra = rawBrand.trim();
    }
  }
  if (!brand) brand = { name: cap(rawBrand.trim()) || 'Desconocida', origin: 'OTROS' };

  let model = rawModel.trim();
  if (extra) {
    const nm = norm(model);
    const ne = norm(extra);
    if (!nm) model = extra;
    else if (ne.includes(nm)) model = extra;
    else if (!nm.includes(ne)) model = `${extra} ${model}`;
  }
  // "Mazda 3" en el campo modelo de un Mazda → "3"
  const brandWord = new RegExp(`^${brand.name.split(/[\s-]/)[0]}\\s+(?=\\S)`, 'i');
  return { brand: brand.name, origin: brand.origin, model: formatModel(model.replace(brandWord, '')) };
}

function formatToken(tok) {
  const bare = tok.replace(/[^\p{L}\p{N}.,-]/gu, '');
  if (!bare) return tok;
  const low = bare.toLowerCase();
  const hasDigit = /\d/.test(bare);
  if (hasDigit) {
    if (/^i[x]?\d{2}n?$/i.test(bare)) return tok.replace(/^(i[x]?\d{2})(n?)$/i, (_, a, n) => a.toLowerCase() + (n ? ' N' : '')); // Hyundai i20 N, ix35
    if (/^\d{2,3}(?:d|i|ci|xd|cd|xi|e|is|ti)$/.test(low)) return tok.toLowerCase(); // nomenclatura BMW: 330xd, 118d…
    if (/^\d+[.,]\d+[a-z]{0,2}$/.test(low)) return tok.toLowerCase(); // cilindradas: 2.0i
    if (/^[a-z]+[A-Z]/.test(bare)) return tok; // sDrive18d
    return tok.toUpperCase();
  }
  if (UPPER_TOKENS.has(low)) return tok.toUpperCase();
  if (bare === low || (bare.length > 3 && bare === bare.toUpperCase())) return cap(tok.toLowerCase());
  return tok;
}
const formatModel = (s) => s
  .replace(/(\d),(\d)/g, '$1.$2')
  .replace(/\s*\/\s*/g, ' / ')
  .replace(/\s+/g, ' ')
  .trim()
  .split(' ')
  .map(formatToken)
  .join(' ');

function parseYear(s = '') {
  const all = s.match(/\b(19[5-9]\d|20[0-4]\d)\b/g);
  return all ? Number(all[all.length - 1]) : null;
}

function parsePower(s = '') {
  const nums = (s.match(/\d+(?:[.,]\d+)?/g) || []).map((n) => Number(n.replace(',', '.'))).filter((n) => n >= 30 && n <= 2500);
  if (!nums.length) return { cv: null, approx: false };
  const approx = nums.length > 1 || /[¿?~≈]|aprox|sobre|unos|\+-|±/i.test(s);
  return { cv: Math.round(Math.max(...nums)), approx };
}

const STOCK_RE = /^(?:stock|de serie|serie|ningun[ao]?|nada|naita|sin modificaciones|100 (?:de serie|stock|serie)|original|ninguna por ahora)\b/;
function parseMods(s = '') {
  const text = s.replace(/\s+/g, ' ').trim();
  const plain = norm(text);
  if (!plain) return { mods: [], modsText: '', stock: null }; // vacío, "." o solo emojis
  const stock = STOCK_RE.test(plain);
  const list = stock ? [] : text.split(/\s*(?:,|\+|;)\s*/).map((x) => x.replace(/^[.\s]+|[.\s]+$/g, '')).filter((x) => x.length > 1).map(cap);
  return { mods: list, modsText: cap(text), stock };
}

function parseHandles(s = '', network = 'instagram') {
  if (!s) return [];
  const out = new Set();
  const urlRe = network === 'instagram' ? /instagram\.com\/([A-Za-z0-9._]+)/gi : /tiktok\.com\/@?([A-Za-z0-9._]+)/gi;
  let m;
  while ((m = urlRe.exec(s))) out.add(m[1].toLowerCase());
  if (out.size) return [...out];
  const cleaned = s.replace(/https?:\/\/\S+/g, '').replace(/\(.*?\)/g, '').trim();
  for (let part of cleaned.split(/\s*\/\s*|\s*,\s*|\s+y\s+/)) {
    part = part.replace(/^@+/, '').trim();
    if (/[A-Za-z0-9]\s+[A-Za-z0-9]/.test(part)) continue; // varias palabras → no es un usuario
    part = part.replace(/\s+/g, '').replace(/^@+/, '');
    if (/^[A-Za-z0-9._]{2,30}$/.test(part)) out.add(part.toLowerCase());
  }
  return [...out];
}

function parseOwner(s = '') {
  const clean = s.replace(/\s+/g, ' ').trim();
  const parts = clean.split(/\s*\/\s*|\s*\(\s*|\s*\)\s*/).map((x) => x.trim()).filter(Boolean);
  const name = cap(parts[0] || 'Miembro');
  const alias = parts.slice(1).join(' · ');
  return { owner: name, alias: alias ? cap(alias) : '' };
}

export const slug = (s) => norm(s).replace(/\s+/g, '-').slice(0, 60);

/* ------------------------------------------------------------------ */
/* 5. Construcción del garaje                                          */
/* ------------------------------------------------------------------ */

function buildGarage(messages) {
  const cars = new Map(); // clave interna (incluye remitente) → coche
  const lastBySender = new Map();
  const pendingPhotos = new Map();
  const removed = new Set();

  for (const msg of messages) {
    if (msg.system) {
      const rm = msg.body.match(REMOVED_RE);
      if (rm) rm[2].split(/,\s*|\s+y\s+/).forEach((x) => removed.add(x.replace(/^~\s*/, '').trim()));
      const lf = msg.body.match(LEFT_RE);
      if (lf) removed.add(lf[1].replace(/^~\s*/, '').trim());
      const jn = msg.body.match(JOINED_RE);
      if (jn) (jn[1] || jn[2] || jn[3] || jn[4] || '').split(/,\s*|\s+y\s+/).forEach((x) => removed.delete(x.replace(/^~\s*/, '').trim()));
      continue;
    }
    // Anuncios que la web genera al aprobar un coche de una cuenta (llevan el enlace a su
    // ficha): ese coche ya está en la web, no se vuelve a crear desde el chat.
    if (/#coche\/[a-z0-9-]+/i.test(msg.body) && /vercel\.app|touge/i.test(msg.body)) continue;
    const photos = ATTACH_RE.map((re) => msg.body.match(re)?.[1]).filter(Boolean);
    const fields = parseTemplate(msg.body);
    const isCard = (fields.brand || fields.model) && Object.keys(fields).length >= 3;

    if (!isCard) {
      // Foto suelta: se asocia a la ficha anterior del mismo miembro (≤30 min) o a la siguiente.
      if (photos.length) {
        const prev = lastBySender.get(msg.sender);
        if (prev && msg.date - prev.updated <= 30 * 60e3 && prev.photos.length === 0) prev.photos.push(...photos);
        else pendingPhotos.set(msg.sender, { photos, date: msg.date });
      }
      continue;
    }

    const pend = pendingPhotos.get(msg.sender);
    if (pend && msg.date - pend.date <= 30 * 60e3) photos.unshift(...pend.photos);
    pendingPhotos.delete(msg.sender);

    const { brand, origin, model } = resolveBrand(fields.brand, fields.model);
    const key = `${msg.sender}|${norm(brand)}|${norm(model).replace(/\s+/g, '')}`;
    const existing = cars.get(key);
    const car = existing || { key, sender: msg.sender, first: msg.date, photos: [], raw: {} };
    // Los datos más recientes mandan; las fotos se acumulan.
    for (const [k, v] of Object.entries(fields)) if (v && v.trim()) car.raw[k] = v.trim();
    Object.assign(car, { brand, origin, model, updated: msg.date });
    for (const p of photos) if (!car.photos.includes(p)) car.photos.push(p);
    cars.set(key, car);
    lastBySender.set(msg.sender, car);
  }

  const ids = new Set();
  const list = [];
  for (const car of cars.values()) {
    if (removed.has(car.sender)) continue; // miembros que ya no están en el grupo
    const r = car.raw;
    const { owner, alias } = parseOwner(r.owner);
    const power = parsePower(r.power);
    const mods = parseMods(r.mods);
    let id = slug(`${car.brand} ${car.model} ${owner}`);
    for (let i = 2; ids.has(id); i++) id = `${slug(`${car.brand} ${car.model} ${owner}`)}-${i}`;
    ids.add(id);
    const year = parseYear(r.year);
    const engine = (r.engine || '').replace(/\s+/g, ' ').trim();
    list.push({
      id,
      owner,
      alias,
      brand: car.brand,
      model: car.model || '',
      ...madeIn(car.brand, car.model, engine, year),
      type: MOTO_BRANDS.has(car.brand) ? 'moto' : 'coche',
      year,
      engine,
      cv: power.cv,
      cvApprox: power.approx,
      powerText: (r.power || '').trim(),
      stock: mods.stock,
      mods: mods.mods,
      modsText: mods.modsText,
      instagram: parseHandles(r.instagram, 'instagram'),
      tiktok: parseHandles(r.tiktok, 'tiktok'),
      joined: car.first.toISOString().slice(0, 10),
      _photos: car.photos,
    });
  }
  return list;
}

/* ------------------------------------------------------------------ */
/* 6. Fotos: deduplicado visual + WebP optimizado                      */
/* ------------------------------------------------------------------ */

async function fingerprint(buf) {
  const { data } = await sharp(buf).rotate().resize(16, 16, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  return data;
}
const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;

async function processPhotos(cars, images) {
  fs.mkdirSync(OUT_IMG, { recursive: true });
  const plates = loadPlates();
  const unreviewed = [];
  const keep = new Set();
  let written = 0;
  for (const car of cars) {
    const unique = [];
    for (const file of car._photos) {
      const load = images.get(file);
      if (!load) { console.warn(`  ⚠ Foto no incluida en la exportación: ${file} (${car.id})`); continue; }
      const buf = load();
      const meta = await sharp(buf).rotate().metadata();
      const area = (meta.autoOrient?.width ?? meta.width) * (meta.autoOrient?.height ?? meta.height);
      const fp = await fingerprint(buf);
      const dup = unique.find((u) => diff(u.fp, fp) < 10);
      if (dup) { if (area > dup.area) Object.assign(dup, { buf, area, file }); continue; }
      unique.push({ buf, fp, area, file });
    }
    car.photos = [];
    for (const u of unique) {
      // Matrículas: sin revisar en data/plates.json → no se publica la foto.
      const boxes = plates[u.file];
      if (!Array.isArray(boxes)) {
        unreviewed.push(`${u.file} (${car.id})`);
        continue;
      }
      const covered = await coverPlates(u.buf, boxes);
      const hash = crypto.createHash('sha1').update(u.buf).update(JSON.stringify(boxes)).digest('hex').slice(0, 8);
      const base = `${car.id}-${hash}`;
      const img = sharp(covered);
      const { width, height } = await img.clone().resize(IMG_SIZES[1], IMG_SIZES[1], { fit: 'inside', withoutEnlargement: true }).toBuffer({ resolveWithObject: true }).then((r) => r.info);
      const { r, g, b } = (await img.clone().resize(32, 32, { fit: 'cover' }).stats()).dominant;
      for (const size of IMG_SIZES) {
        for (const fmt of ['avif', 'webp']) {
          const out = path.join(OUT_IMG, `${base}-${size}.${fmt}`);
          keep.add(path.basename(out));
          if (fs.existsSync(out)) continue;
          const resized = img.clone().resize(size, size, { fit: 'inside', withoutEnlargement: true });
          await (fmt === 'avif' ? resized.avif({ quality: size > 1000 ? 55 : 48, effort: 4 }) : resized.webp({ quality: size > 1000 ? 80 : 74, effort: 5 })).toFile(out);
          written++;
        }
      }
      car.photos.push({ src: `img/garage/${base}`, w: width, h: height, color: `rgb(${r},${g},${b})` });
    }
    delete car._photos;
  }
  let removedFiles = 0;
  for (const f of fs.readdirSync(OUT_IMG)) if (/\.(webp|avif)$/.test(f) && !keep.has(f)) { fs.unlinkSync(path.join(OUT_IMG, f)); removedFiles++; }
  if (unreviewed.length) {
    console.warn(`  ⚠ ${unreviewed.length} foto(s) sin revisar matrículas, NO publicadas (ejecuta "npm run plates"):`);
    unreviewed.forEach((x) => console.warn(`    · ${x}`));
  }
  return { written, removedFiles };
}

/* ------------------------------------------------------------------ */
/* 7. Overrides manuales                                               */
/* ------------------------------------------------------------------ */

/**
 * Coches añadidos a mano (fichas enviadas por privado, fuera del canal):
 * "add" en data/garage.overrides.json, con los mismos campos de la plantilla
 * y las fotos en Docs/garage-manual/. Las fotos pasan por el mismo control de
 * matrículas que las del chat.
 */
const MANUAL_DIR = path.join(ROOT, 'Docs', 'garage-manual');
function manualCars(images, takenIds) {
  if (!fs.existsSync(OVERRIDES_FILE)) return [];
  const list = JSON.parse(fs.readFileSync(OVERRIDES_FILE, 'utf8')).add || [];
  return list.map((f) => {
    const { brand, model } = resolveBrand(f.brand, f.model);
    const { owner, alias } = parseOwner(f.owner);
    const power = parsePower(String(f.power ?? ''));
    const mods = parseMods(f.mods);
    const year = parseYear(String(f.year ?? ''));
    const engine = (f.engine || '').replace(/\s+/g, ' ').trim();
    const id = f.id || slug(`${brand} ${model} ${owner}`);
    if (takenIds.has(id)) throw new Error(`El coche añadido a mano "${id}" ya existe en el chat`);
    const photos = [];
    for (const file of f.photos || []) {
      const full = path.join(MANUAL_DIR, file);
      if (!fs.existsSync(full)) { console.warn(`  ⚠ Foto manual no encontrada: Docs/garage-manual/${file}`); continue; }
      images.set(file, () => fs.readFileSync(full));
      photos.push(file);
    }
    return {
      id, owner, alias, brand, model,
      ...madeIn(brand, model, engine, year),
      type: MOTO_BRANDS.has(brand) ? 'moto' : 'coche',
      year, engine,
      cv: power.cv, cvApprox: power.approx, powerText: String(f.power ?? '').trim(),
      stock: mods.stock, mods: mods.mods, modsText: mods.modsText,
      instagram: parseHandles(f.instagram, 'instagram'),
      tiktok: parseHandles(f.tiktok, 'tiktok'),
      joined: f.joined,
      ...(f.role ? { role: f.role } : {}),
      _photos: photos,
    };
  });
}

function applyOverrides(cars) {
  if (!fs.existsSync(OVERRIDES_FILE)) return cars;
  const ov = JSON.parse(fs.readFileSync(OVERRIDES_FILE, 'utf8'));
  const hide = new Set(ov.hide || []);
  const unknown = Object.keys(ov.cars || {}).filter((id) => !cars.some((c) => c.id === id));
  if (unknown.length) console.warn(`  ⚠ Overrides para ids que no existen: ${unknown.join(', ')}`);
  return cars
    .filter((c) => !hide.has(c.id))
    .map((c) => {
      const o = ov.cars?.[c.id];
      if (!o) return c;
      const merged = { ...c, ...o };
      // País de fabricación: el indicado a mano o recalculado con los datos corregidos.
      if (o.madeIn) merged.origin = o.origin || originOf(o.madeIn);
      else if (!o.origin && (o.brand || o.model || o.engine || o.year)) Object.assign(merged, madeIn(merged.brand, merged.model, merged.engine, merged.year));
      if (typeof o.cover === 'number' && c.photos[o.cover]) merged.photos = [c.photos[o.cover], ...c.photos.filter((_, i) => i !== o.cover)];
      delete merged.cover;
      return merged;
    });
}

/* ------------------------------------------------------------------ */

async function main() {
  const src = process.argv[2] ? path.resolve(process.argv[2]) : findDefaultSource();
  if (!src || !fs.existsSync(src)) {
    console.error('✖ No encuentro la exportación del chat. Uso: npm run sync -- "ruta/al/chat.zip"');
    process.exit(1);
  }
  console.log(`峠 TOUGE SPIRIT · Sincronizando THE GARAGE\n  Fuente: ${path.relative(ROOT, src) || src}`);
  const { text, images } = openExport(src);
  const messages = parseMessages(text);
  let cars = buildGarage(messages);
  cars.push(...manualCars(images, new Set(cars.map((c) => c.id))));
  const { written, removedFiles } = await processPhotos(cars, images);
  cars = applyOverrides(cars);
  const rules = loadModelRules();
  for (const c of cars) {
    const t = trivia(rules, c);
    c.factory ??= t.factory; // un "factory"/"facts" en los overrides manda
    c.facts ??= t.facts;
    c.tech ??= t.tech;
    c.search ??= t.search;
    c.resources ??= t.resources;
  }
  // Fichas técnicas completas por versión (data/fichas.json), asignadas por id.
  const specs = loadSpecs();
  for (const c of cars) if (specs.has(c.id)) c.spec = specs.get(c.id);
  const unknownSpecs = [...specs.keys()].filter((id) => !cars.some((c) => c.id === id));
  if (unknownSpecs.length) console.warn(`  ⚠ Fichas técnicas para ids que no existen: ${unknownSpecs.join(", ")}`);
  for (const c of cars) delete c.cover;
  cars.sort((a, b) => b.joined.localeCompare(a.joined));

  const payload = {
    updated: new Date().toISOString(),
    lastEntry: cars[0]?.joined ?? null,
    count: cars.length,
    cars,
  };
  fs.mkdirSync(OUT_DATA, { recursive: true });
  fs.writeFileSync(path.join(OUT_DATA, 'garage.json'), JSON.stringify(payload, null, 2));

  const noPhoto = cars.filter((c) => !c.photos.length).length;
  console.log(`  Mensajes leídos: ${messages.length}`);
  console.log(`  Vehículos publicados: ${cars.length} (${noPhoto} sin foto)`);
  console.log(`  Imágenes nuevas: ${written} · eliminadas: ${removedFiles}`);
  console.log('  ✔ web/public/data/garage.json actualizado');
}

// Solo se ejecuta al lanzarlo directamente (otros scripts importan sus funciones).
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('✖', err.message);
    process.exit(1);
  });
}
