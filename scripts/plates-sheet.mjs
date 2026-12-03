#!/usr/bin/env node
/**
 * Hojas de revisión de matrículas.
 *
 *   npm run plates                 → solo fotos SIN REVISAR (las que no están en data/plates.json)
 *   npm run plates -- --all        → todas, con las zonas ya marcadas dibujadas en rojo
 *
 * Genera imágenes en ./plates-review/ con cada foto cuadriculada al 10 %.
 * Con la cuadrícula se leen las coordenadas de cada matrícula y se apuntan
 * en data/plates.json como [x, y, ancho, alto] (valores de 0 a 1).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { findDefaultSource, openExport } from './sync-garage.mjs';
import { loadPlates, coverPlates } from './lib/plates.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'plates-review');
const TILE = 460;
const COLS = 3;
const ROWS = 2;

const all = process.argv.includes('--all');
const preview = process.argv.includes('--preview'); // aplica el difuminado para comprobarlo
const src = process.argv.slice(2).find((a) => !a.startsWith('--') && fs.existsSync(a)) || findDefaultSource();
const plates = loadPlates();

const items = [];
const { images } = openExport(src);
for (const [name, load] of images) items.push({ name, load });
for (const f of fs.readdirSync(path.join(ROOT, 'Docs'))) {
  if (/\.(jpe?g|png)$/i.test(f) && !/logo/i.test(f)) items.push({ name: `Docs/${f}`, load: () => fs.readFileSync(path.join(ROOT, 'Docs', f)) });
}
const todo = items.filter((it) => all || !(it.name in plates));
if (!todo.length && !process.argv.includes('--zoom')) { console.log('✔ Todas las fotos tienen las matrículas revisadas.'); process.exit(0); }

fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) fs.unlinkSync(path.join(OUT, f));

async function tile(it) {
  const boxes = plates[it.name] || [];
  const buf = preview ? await coverPlates(it.load(), boxes) : await sharp(it.load()).rotate().toBuffer();
  const img = await sharp(buf).resize(TILE, TILE, { fit: 'inside' }).toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = img.info;
  let svg = `<svg width="${w}" height="${h + 26}" xmlns="http://www.w3.org/2000/svg"><rect y="${h}" width="${w}" height="26" fill="#000"/>`;
  for (let i = 1; i < 10; i++) {
    const x = (w * i) / 10;
    const y = (h * i) / 10;
    svg += `<line x1="${x}" y1="0" x2="${x}" y2="${h}" stroke="#0ff" stroke-opacity=".55" stroke-width="${i === 5 ? 1.5 : 0.75}"/>`;
    svg += `<line x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="#0ff" stroke-opacity=".55" stroke-width="${i === 5 ? 1.5 : 0.75}"/>`;
    svg += `<text x="${x + 2}" y="11" font-size="11" fill="#ff0" font-family="Arial">${i}</text><text x="2" y="${y - 2}" font-size="11" fill="#ff0" font-family="Arial">${i}</text>`;
  }
  if (!preview) for (const [x, y, bw, bh] of boxes) svg += `<rect x="${x * w}" y="${y * h}" width="${bw * w}" height="${bh * h}" fill="none" stroke="#f00" stroke-width="2"/>`;
  svg += `<text x="6" y="${h + 18}" font-size="14" fill="#fff" font-family="Arial">${it.name.replace(/&/g, '&amp;')}${it.name in plates ? '' : '  · SIN REVISAR'}</text></svg>`;
  const canvas = sharp({ create: { width: w, height: h + 26, channels: 3, background: '#000' } });
  return { w, h: h + 26, buf: await canvas.composite([{ input: img.data, left: 0, top: 0 }, { input: Buffer.from(svg), left: 0, top: 0 }]).png().toBuffer() };
}

// --zoom: un recorte ampliado alrededor de cada matrícula ya difuminada, para comprobar que no se lee nada.
if (process.argv.includes('--zoom')) {
  const crops = [];
  for (const it of items.filter((x) => plates[x.name]?.length && (all || process.argv.some((a) => x.name.includes(a))))) {
    const covered = await coverPlates(it.load(), plates[it.name]);
    const { width: W, height: H } = await sharp(covered).metadata();
    for (const [x, y, w, h] of plates[it.name]) {
      const cw = Math.min(W, Math.round(Math.max(w * 2.6, 0.22) * W));
      const ch = Math.min(H, Math.round(cw * 0.55));
      const left = Math.max(0, Math.min(W - cw, Math.round((x + w / 2) * W - cw / 2)));
      const top = Math.max(0, Math.min(H - ch, Math.round((y + h / 2) * H - ch / 2)));
      const img = await sharp(covered).extract({ left, top, width: cw, height: ch }).resize(330, 180, { fit: 'fill' }).toBuffer();
      const label = Buffer.from(`<svg width="330" height="20"><rect width="330" height="20" fill="#000"/><text x="4" y="14" font-size="12" fill="#fff" font-family="Arial">${it.name.replace(/&/g, '&amp;')}</text></svg>`);
      crops.push(await sharp({ create: { width: 330, height: 200, channels: 3, background: '#000' } }).composite([{ input: img, top: 0, left: 0 }, { input: label, top: 180, left: 0 }]).png().toBuffer());
    }
  }
  const per = 12;
  for (let i = 0, n = 0; i < crops.length; i += per) {
    const layers = crops.slice(i, i + per).map((input, k) => ({ input, left: (k % 4) * 336, top: Math.floor(k / 4) * 206 }));
    await sharp({ create: { width: 4 * 336, height: 3 * 206, channels: 3, background: '#222' } }).composite(layers).jpeg({ quality: 85 }).toFile(path.join(OUT, `zoom-${String(++n).padStart(2, '0')}.jpg`));
  }
  console.log(`✔ ${crops.length} recortes ampliados en plates-review/`);
  process.exit(0);
}

let n = 0;
for (let i = 0; i < todo.length; i += COLS * ROWS) {
  const tiles = await Promise.all(todo.slice(i, i + COLS * ROWS).map(tile));
  const layers = tiles.map((t, k) => ({ input: t.buf, left: (k % COLS) * (TILE + 8), top: Math.floor(k / COLS) * (TILE + 34) }));
  await sharp({ create: { width: COLS * (TILE + 8), height: ROWS * (TILE + 34), channels: 3, background: '#222' } })
    .composite(layers)
    .jpeg({ quality: 82 })
    .toFile(path.join(OUT, `hoja-${String(++n).padStart(2, '0')}.jpg`));
}
console.log(`✔ ${todo.length} fotos en ${n} hojas → plates-review/`);
