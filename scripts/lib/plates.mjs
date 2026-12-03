/**
 * Matrículas: lectura de data/plates.json y difuminado de las zonas marcadas.
 *
 * data/plates.json → { "<nombre de archivo>": [[x, y, w, h], …] }
 *   Coordenadas normalizadas (0–1) sobre la foto ya orientada.
 *   Una lista vacía significa "revisada, no se ve ninguna matrícula".
 *   Si una foto no aparece en el archivo, está SIN REVISAR y no se publica.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PLATES_FILE = path.join(ROOT, 'data', 'plates.json');

export function loadPlates() {
  if (!fs.existsSync(PLATES_FILE)) return {};
  const raw = JSON.parse(fs.readFileSync(PLATES_FILE, 'utf8'));
  delete raw._ayuda;
  return raw;
}

/** Devuelve la imagen orientada con las matrículas difuminadas (JPEG de alta calidad). */
export async function coverPlates(buf, boxes = []) {
  const base = await sharp(buf).rotate().jpeg({ quality: 95 }).toBuffer();
  if (!boxes.length) return base;
  const { width: W, height: H } = await sharp(base).metadata();
  const layers = [];
  for (const [x, y, w, h] of boxes) {
    // Margen extra para no dejar dígitos en el borde.
    const padX = w * 0.3;
    const padY = h * 0.45;
    const left = Math.max(0, Math.round((x - padX) * W));
    const top = Math.max(0, Math.round((y - padY) * H));
    const width = Math.min(W - left, Math.round((w + padX * 2) * W));
    const height = Math.min(H - top, Math.round((h + padY * 2) * H));
    if (width < 4 || height < 4) continue;
    // Reducir a unos pocos píxeles y volver a ampliar: ilegible y sin bordes duros.
    const tiny = await sharp(base).extract({ left, top, width, height }).resize(Math.max(3, Math.round(width / 28)), Math.max(2, Math.round(height / 28)), { fit: 'fill' }).toBuffer();
    const blob = await sharp(tiny).resize(width, height, { fit: 'fill', kernel: 'cubic' }).blur(Math.max(1, Math.min(width, height) / 6)).removeAlpha().png().toBuffer();
    // Bordes suaves: máscara redondeada y desenfocada para que no quede un rectángulo duro.
    // La opacidad sube desde el borde de la zona hasta el centro (transición de ancho f).
    // Los lados que tocan el borde de la foto no se suavizan: si no, se verían los dígitos del borde.
    const f = Math.max(2, Math.round(Math.min(width, height) * 0.22));
    const openL = left === 0;
    const openT = top === 0;
    const openR = left + width >= W;
    const openB = top + height >= H;
    const alpha = Buffer.alloc(width * height);
    for (let yy = 0; yy < height; yy++) {
      for (let xx = 0; xx < width; xx++) {
        const d = Math.min(openL ? f : xx, openR ? f : width - 1 - xx, openT ? f : yy, openB ? f : height - 1 - yy);
        const t = Math.min(1, d / f);
        alpha[yy * width + xx] = Math.round(255 * t * t * (3 - 2 * t));
      }
    }
    const soft = await sharp(blob).joinChannel(alpha, { raw: { width, height, channels: 1 } }).png().toBuffer();
    layers.push({ input: soft, left, top });
  }
  return sharp(base).composite(layers).jpeg({ quality: 95 }).toBuffer();
}
