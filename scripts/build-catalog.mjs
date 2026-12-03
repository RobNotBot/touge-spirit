// Catálogo de versiones para "Mi garaje": cuando un miembro añade su coche y elige
// su versión, se rellenan solos los datos y la ficha técnica completa.
// Sale de data/fichas.json (fichas con fuente) + data/modelos.json + El Garaje.
// Uso: npm run catalog (también se ejecuta tras npm run sync).
// Salida: web/public/data/catalogo.json (la web lo descarga solo al añadir un coche).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND_COUNTRY, COUNTRY_ORIGIN, EUROPE, MODEL_COUNTRY, loadSpecs, norm } from './sync-garage.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const garage = read('web/public/data/garage.json');
const fichas = read('data/fichas.json').fichas || [];
const reglas = read('data/modelos.json').reglas || [];
const specs = loadSpecs();
const byId = new Map(garage.cars.map((c) => [c.id, c]));
const id = (s) => norm(s).replace(/\s+/g, '-').slice(0, 110);

const versions = [];
const seen = new Set();
for (const f of fichas) {
  const car = (f.coches || []).map((x) => byId.get(x)).find(Boolean);
  if (!car) {
    console.warn(`  ⚠ Ficha sin coche en El Garaje, no entra en el catálogo: ${f.version}`);
    continue;
  }
  const vid = id(f.version);
  if (seen.has(vid)) continue;
  seen.add(vid);
  const motor = f['Motor'] || {};
  const power = Object.values(motor).join(' ').match(/(\d{2,4})\s*CV/);
  // Modelo y motor limpios, sacados de la versión y la ficha (lo que escribió cada dueño es muy variado)
  const brand = f.marca || car.brand;
  const noBrand = f.version.toLowerCase().startsWith(brand.toLowerCase()) ? f.version.slice(brand.length) : f.version;
  const model = f.modelo || noBrand.replace(/(\s*\([^)]*\))+\s*$/, '').trim().slice(0, 60);
  const cc = Number(String(motor['Cilindrada'] || '').replace(/\./g, '').match(/\d{3,5}/)?.[0]);
  const fuel = String(motor['Combustible'] || '').toLowerCase();
  const engine = f.motor || [cc ? (cc / 1000).toFixed(1) : '', fuel].filter(Boolean).join(' ') || car.engine;
  versions.push({
    id: vid,
    brand,
    model,
    version: f.version,
    type: car.type,
    engine,
    cv: f.cv ?? (power ? Number(power[1]) : car.cv),
    madeIn: car.madeIn,
    origin: car.origin,
    factory: car.factory || '',
    facts: car.facts || [],
    tech: car.tech || [],
    search: car.search || `${car.brand} ${car.model}`,
    resources: car.resources || [],
    spec: specs.get(car.id),
  });
}
versions.sort((a, b) => a.brand.localeCompare(b.brand, 'es') || a.model.localeCompare(b.model, 'es') || a.version.localeCompare(b.version, 'es'));

const brands = { ...BRAND_COUNTRY };
for (const c of garage.cars) if (!(c.brand in brands)) brands[c.brand] = c.madeIn || '';

const catalog = {
  _ayuda: 'Generado por scripts/build-catalog.mjs: no lo edites a mano. Para añadir versiones, añade fichas con fuente en data/fichas.json.',
  updated: new Date().toISOString(),
  versions,
  brands,
  // Reglas para coches que no están en el catálogo (las mismas que usa npm run sync)
  modelCountry: MODEL_COUNTRY.map(([b, re, country, from, to]) => [b, re.source, country, from ?? null, to ?? null]),
  countryOrigin: COUNTRY_ORIGIN,
  europe: [...EUROPE],
  rules: reglas.map(({ marca, modelo, desde, hasta, fabrica, curiosidades, busqueda, tecnica, recursos }) =>
    ({ marca, modelo, desde, hasta, fabrica, curiosidades, busqueda, tecnica, recursos })),
};
fs.writeFileSync(path.join(ROOT, 'web', 'public', 'data', 'catalogo.json'), JSON.stringify(catalog));
console.log(`  ✔ web/public/data/catalogo.json: ${versions.length} versiones, ${Object.keys(brands).length} marcas`);
