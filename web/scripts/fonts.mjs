// Tipografías alojadas en la propia web (sin Google Fonts: así no se envía la IP
// de cada visitante a Google, como exige el RGPD). Genera src/fonts.css con:
//   · Saira (variable: ancho y peso) y Chakra Petch: solo alfabeto latino.
//   · Noto Sans JP: solo los trozos que contienen los caracteres japoneses que
//     de verdad aparecen en la web (se buscan en src/). Así no se suben cientos
//     de archivos de fuente.
// Se ejecuta solo antes de npm run build / npm start.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NM = path.join(WEB, 'node_modules');
const OUT = path.join(WEB, 'src', 'fonts.css');

/** Bloques @font-face de un CSS de Fontsource, con su ruta reescrita. */
function faces(pkg, file) {
  const css = fs.readFileSync(path.join(NM, pkg, file), 'utf8');
  return [...css.matchAll(/\/\* ([^*]+) \*\/\s*(@font-face\s*{[^}]+})/g)].map(([, name, block]) => ({
    name,
    block: block
      // solo woff2 (todos los navegadores actuales); la ruta, relativa a src/
      .replace(/src:\s*([^;]+);/, (_, src) => {
        const woff2 = src.split(/,\s*(?=url)/).find((s) => s.includes('.woff2'));
        return `src: ${woff2.replace(/url\(\.\/files\//, `url(../node_modules/${pkg}/files/`).trim()};`;
      }),
  }));
}

const latin = (f) => /-(latin|latin-ext)-/.test(f.name);

// Caracteres japoneses usados en la web
const used = new Set();
(function scan(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) scan(p);
    else if (/\.(html|ts)$/.test(e.name)) for (const ch of fs.readFileSync(p, 'utf8').matchAll(/[　-ヿ一-鿿＀-￯]/g)) used.add(ch[0].codePointAt(0));
  }
})(path.join(WEB, 'src'));

function inRange(block) {
  const range = block.match(/unicode-range:\s*([^;]+);/)?.[1] ?? '';
  return range.split(',').some((r) => {
    const [a, b] = r.trim().replace(/^U\+/i, '').split('-').map((h) => parseInt(h, 16));
    return [...used].some((cp) => cp >= a && cp <= (b ?? a));
  });
}

const blocks = [
  ...faces('@fontsource-variable/saira', 'wdth.css').filter(latin),
  ...faces('@fontsource-variable/saira', 'wdth-italic.css').filter(latin),
  ...['500', '600', '700'].flatMap((w) => faces('@fontsource/chakra-petch', `${w}.css`).filter(latin)),
  ...['700', '900'].flatMap((w) => faces('@fontsource/noto-sans-jp', `${w}.css`).filter((f) => inRange(f.block))),
].map((f) => f.block.replace("font-family: 'Saira Variable'", "font-family: 'Saira'"));

fs.writeFileSync(OUT, `/* Generado por scripts/fonts.mjs: no lo edites a mano. */\n${blocks.join('\n')}\n`);
console.log(`  ✔ src/fonts.css: ${blocks.length} tipografías (${used.size} caracteres japoneses)`);
