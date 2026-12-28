/** Trozos de un texto escrito por alguien: lo que es un enlace https (y nada más) lleva href. */
export interface TextPart {
  text: string;
  href: string | null;
}

const HTTPS = /https:\/\/[^\s]+/gi;

function safeUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** Parte el texto para pintarlo con enlaces. Nunca genera HTML: la plantilla escapa cada trozo. */
export function linkParts(text: string | null | undefined): TextPart[] {
  const source = text ?? '';
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of source.matchAll(HTTPS)) {
    const raw = m[0].replace(/[.,;:!?)\]»"']+$/, ''); // la puntuación de la frase no es del enlace
    if (m.index > last) parts.push({ text: source.slice(last, m.index), href: null });
    parts.push({ text: raw, href: safeUrl(raw) });
    last = m.index + raw.length;
  }
  if (last < source.length) parts.push({ text: source.slice(last), href: null });
  return parts;
}

/** Texto libre, pero sin más enlaces que los https (la base de datos comprueba lo mismo). */
export function onlyHttpsLinks(text: string): boolean {
  return !/(:\/\/|\bwww\.|\b(javascript|vbscript|data|file|blob):)/i.test(text.replace(HTTPS, ''));
}
