#!/usr/bin/env node
/**
 * Genera los recursos estáticos de la web a partir de las imágenes de ./Docs
 * (logo con transparencia, portada, cartel del evento, galería, imagen social).
 * Uso: npm run assets
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { loadPlates, coverPlates } from './lib/plates.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(ROOT, 'Docs');
const OUT = path.join(ROOT, 'web', 'public', 'img');
fs.mkdirSync(OUT, { recursive: true });

const doc = (f) => path.join(DOCS, f);
const out = (f) => path.join(OUT, f);

/** Logo blanco sobre negro → blanco con canal alfa (luminancia = opacidad). */
async function logoToAlpha(src, ink = 255) {
  const { data, info } = await sharp(src).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const rgba = Buffer.alloc(width * height * 4);
  const rows = new Array(height).fill(0);
  let minX = width, maxX = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const l = data[y * width + x];
      const a = Math.max(0, Math.min(255, Math.round(((l - 28) * 255) / (225 - 28))));
      const i = (y * width + x) * 4;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = ink;
      rgba[i + 3] = a;
      if (a > 60) { rows[y]++; minX = Math.min(minX, x); maxX = Math.max(maxX, x); }
    }
  }
  // Bloques de filas con contenido: [logotipo] … hueco … [ALMERÍA MOTOR CLUB]
  const blocks = [];
  let start = -1;
  rows.forEach((n, y) => {
    if (n > 0 && start < 0) start = y;
    if ((n === 0 || y === height - 1) && start >= 0) { blocks.push([start, y]); start = -1; }
  });
  const merged = [];
  for (const b of blocks) {
    const last = merged[merged.length - 1];
    if (last && b[0] - last[1] < 25) last[1] = b[1];
    else merged.push([...b]);
  }
  const top = merged[0][0];
  const markBottom = merged[0][1];
  const fullBottom = merged[merged.length - 1][1];
  const img = sharp(rgba, { raw: { width, height, channels: 4 } });
  const pad = 6;
  const box = (bottom) => ({ left: minX - pad, top: top - pad, width: maxX - minX + pad * 2, height: bottom - top + pad * 2 });
  return { img, mark: box(markBottom), full: box(fullBottom) };
}

async function main() {
  const plates = loadPlates();
  for (const f of fs.readdirSync(OUT)) if (/\.(webp|avif|png|jpg)$/.test(f) && !/^favicon/.test(f)) fs.unlinkSync(out(f));

  // Logo blanco con transparencia
  const { img, mark, full } = await logoToAlpha(doc('logo.jpeg'));
  await img.clone().extract(full).resize({ width: 900 }).png({ compressionLevel: 9, palette: true }).toFile(out('logo-full.png'));
  await img.clone().extract(mark).resize({ width: 520 }).png({ compressionLevel: 9, palette: true }).toFile(out('logo-mark.png'));
  await img.clone().extract(full).resize({ width: 900 }).webp({ quality: 90, alphaQuality: 90 }).toFile(out('logo-full.webp'));
  await img.clone().extract(full).resize({ width: 640 }).webp({ quality: 88, alphaQuality: 90 }).toFile(out('logo-full-640.webp'));
  await img.clone().extract(mark).resize({ width: 520 }).webp({ quality: 90, alphaQuality: 90 }).toFile(out('logo-mark.webp'));
  // Logo de la cabecera: se ve a ~116 px, así que basta con 240 px (pantallas de alta densidad)
  await img.clone().extract(mark).resize({ width: 240 }).webp({ quality: 90, alphaQuality: 90 }).toFile(out('logo-mark-240.webp'));

  // Icono para móviles (logo sobre negro)
  const markPng = await img.clone().extract(mark).resize({ width: 150 }).png().toBuffer();
  await sharp({ create: { width: 180, height: 180, channels: 4, background: '#08080a' } })
    .composite([{ input: markPng, gravity: 'center' }])
    .png()
    .toFile(out('apple-touch-icon.png'));

  // Fotografías del grupo, con las matrículas difuminadas (data/plates.json)
  const photos = [
    ['nightTouge.jpeg', 'hero', [640, 900, 1152]],
    ['RutaAlbuluduy.jpeg', 'ruta-alboloduy', [700, 1152]],
    ['navidadEvento.jpeg', 'evento-navidad', [640, 1100]],
    ['navideñocelicai20n.jpeg', 'navidad-celica-i20n', [700, 1300]],
    ['YarisGr.jpeg', 'gr-yaris', [700, 1200]],
    ['i20n.jpeg', 'i20n', [700, 900]],
  ];
  for (const [file, name, widths] of photos) {
    const boxes = plates[`Docs/${file}`];
    if (!Array.isArray(boxes)) throw new Error(`Docs/${file} no tiene las matrículas revisadas en data/plates.json`);
    let covered = await coverPlates(fs.readFileSync(doc(file)), boxes);
    // Portada: el ajuste de color se aplica aquí en vez de con un filtro CSS (más rápido en móvil)
    if (name === 'hero') covered = await sharp(covered).modulate({ saturation: 1.15 }).linear(1.05, -6).jpeg({ quality: 95 }).toBuffer();
    for (const w of widths) {
      await sharp(covered).resize({ width: w, withoutEnlargement: true }).webp({ quality: 74, effort: 6 }).toFile(out(`${name}-${w}.webp`));
    }
    if (name === 'hero') {
      // Imagen para redes sociales (1200×630)
      const ogLogo = await img.clone().extract(full).resize({ width: 620 }).png().toBuffer();
      const shade = Buffer.from(`<svg width="1200" height="630"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".35"/><stop offset="1" stop-color="#000" stop-opacity=".8"/></linearGradient></defs><rect width="1200" height="630" fill="url(#g)"/><rect x="0" y="620" width="1200" height="10" fill="#2a5ce6"/></svg>`);
      await sharp(covered)
        .resize(1200, 630, { fit: 'cover', position: 'attention' })
        .composite([{ input: shade }, { input: ogLogo, gravity: 'center' }])
        .jpeg({ quality: 82, mozjpeg: true })
        .toFile(out('og-image.jpg'));
    }
  }
  console.log('✔ Recursos generados en web/public/img');
}

main().catch((e) => { console.error(e); process.exit(1); });
