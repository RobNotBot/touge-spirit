#!/usr/bin/env node
/** Sirve la web ya compilada (web/dist) con compresión, como la serviría un hosting: npm run preview */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'dist', 'touge-spirit', 'browser');
const PORT = Number(process.env.PORT) || 4300;
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.avif': 'image/avif', '.woff2': 'font/woff2' };

http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = path.normalize(path.join(ROOT, url));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('404'); return; }
    const type = TYPES[path.extname(file)] || 'application/octet-stream';
    // Comprime el texto como lo hará cualquier hosting (Netlify, Cloudflare Pages…)
    if (/text|javascript|json|svg/.test(type) && (req.headers['accept-encoding'] || '').includes('gzip')) {
      res.writeHead(200, { 'Content-Type': type, 'Content-Encoding': 'gzip', 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' }).end(zlib.gzipSync(buf));
      return;
    }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }).end(buf);
  });
}).listen(PORT, () => console.log(`峠 Touge Spirit → http://localhost:${PORT}`));
