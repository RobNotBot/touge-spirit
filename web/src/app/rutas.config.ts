/**
 * Rutas oficiales de Touge Spirit. La próxima (fecha de hoy o futura) sale
 * destacada con su cartel; cuando pasa la fecha, se mueve sola a "Rutas hechas".
 *
 * Para añadir una ruta: copia un bloque y rellénalo. Las rutas sin fecha se
 * consideran ya hechas. El cartel va en web/public/img/rutas/ en dos tamaños
 * (<nombre>-640.webp y <nombre>-1100.webp) y CON LAS MATRÍCULAS TAPADAS
 * (ver scripts/lib/plates.mjs).
 */
export interface OfficialRoute {
  /** Número de ruta oficial. */
  n: number;
  /** Destino principal. */
  title: string;
  /** Zona o parada destacada. */
  place?: string;
  /** Fecha (AAAA-MM-DD). */
  date?: string;
  /** Hora de encuentro. */
  time?: string;
  meet?: string;
  stop?: string;
  end?: string;
  /** Enlaces de Google Maps del recorrido. */
  ida?: string;
  vuelta?: string;
  poster?: { base: string; w: number; h: number; alt: string };
}

export const OFFICIAL_ROUTES: OfficialRoute[] = [
  { n: 1, title: 'Macael' },
  { n: 2, title: 'Cabo de Gata', place: 'Arrecife de las Sirenas' },
  {
    n: 7,
    title: 'Tabernas',
    place: 'Carreteras y paisajes del desierto',
    date: '2026-12-06',
    time: '16:30',
    meet: 'Aparcamiento del Estadio, zona A',
    stop: 'DeLorean Coffee & Drinks (Tabernas)',
    end: 'Lavadero Hipopótamo, Viator',
    ida: 'https://maps.app.goo.gl/U6vm9kJuVFfB3V9y7',
    vuelta: 'https://www.google.com/maps/dir/?api=1&origin=DeLorean+Coffee+%26+Drinks+Tabernas&destination=Lavadero+Hipopotamo+Viator&travelmode=driving&avoid=highways',
    poster: {
      base: 'img/rutas/ruta-7-tabernas',
      w: 864,
      h: 1536,
      alt: 'Cartel de la séptima ruta oficial de Touge Spirit a Tabernas, domingo 6 de diciembre a las 16:30, con los coches del club en un mirador',
    },
  },
];
