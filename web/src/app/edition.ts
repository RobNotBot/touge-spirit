import { Car, fold } from './models';

// Referencias por denominación administrativa, no producción mundial ni total de todas las variantes.
const data: Record<string, [number, string] | [number, string, string]> = {
  'Toyota Celica T23 (7ª Gen)': [3615, 'toyota/familia/celica'],
  'Mazda MX5 ND3': [3407, 'mazda/mazda-mx-5'],
  'Mercedes-Benz Clase C 320': [225, 'mercedes-benz/c-320-cdi'],
  'BMW F36': [10790, 'bmw/familia/420d'],
  'Honda Civic EK': [6092, 'honda/civic'],
  'Nissan Juke': [109484, 'nissan/familia/juke'],
  'Volvo S40': [18377, 'volvo/familia/s40'],
  'Volkswagen Golf GTI 7.5': [1165, 'volkswagen/golf-gti'],
  'Opel Corsa': [178765, 'opel/corsa'],
  'Mazda 2': [11713, 'mazda/mazda-2'],
  'BMW E46 M3': [864, 'bmw/familia/m3'],
  'BMW 330cd': [314, 'bmw/familia/330cd'],
  'Hyundai i30 N': [1168, 'hyundai/i-30-n'],
  'Citroën Saxo VTS': [1736, 'citroen/saxo-16i-vts-3p'],
  'Ford Focus MK3 ST': [
    1,
    'Ventas europeas del Focus ST a finales de 2012. Estimación sin censo español de la versión.',
    'https://www.vertumotors.com/news/ford-focus-st-named-europes-best-selling-hot-hatch/',
  ],
  'Jeep Grand Cherokee WJ': [18066, 'jeep/grand-cherokee'],
  'Hyundai ix35': [25912, 'hyundai/familia/ix35'],
  'BMW E46 320ci': [406, 'bmw/familia/320ci'],
  'Mercedes-Benz C250': [266, 'mercedes-benz/c-250'],
  'BMW Serie 1 118d': [48445, 'bmw/familia/118d'],
  'Honda Prelude 2.0i (BB9)': [280, 'honda/familia/prelude'],
  'BMW 118d Paquete M Pro': [48445, 'bmw/familia/118d'],
  'Nissan 350Z': [109, 'nissan/familia/350z'],
  'BMW 116d': [34948, 'bmw/familia/116d'],
  'BMW E46 330d': [1354, 'bmw/familia/330d'],
  'BMW E46 330xd': [86, 'bmw/familia/330xd'],
  'SEAT Leon': [270993, 'seat/leon'],
  'BMW 420i': [2307, 'bmw/familia/420i'],
  'Renault Megane RS Trophy': [
    2,
    'Versión RS Trophy 300, distinta del Trophy-R. Valor editorial sin censo exclusivo.',
    'https://www.largus.fr/fiche-technique/Renault/Megane/IV%2BBFB/2019/Berline/18%2BT%2B300ch%2BRS%2BTrophy-2046689.html',
  ],
  'Nissan 370Z Nismo': [
    3,
    'Reino Unido · 151 con licencia en el cuarto trimestre de 2025.',
    'https://www.howmanyleft.co.uk/vehicle/nissan_370z_nismo',
  ],
  'Ford Fiesta': [223872, 'ford/fiesta'],
  'BMW X1 sDrive18d': [55070, 'bmw/x1-sdrive18d'],
  'Mazda MX3 / Presso': [
    3,
    'Reino Unido · 51 con licencia bajo MX-3 en el cuarto trimestre de 2025.',
    'https://www.howmanyleft.co.uk/vehicle/mazda_mx-3',
  ],
  'Volkswagen Polo': [240972, 'volkswagen/polo'],
  'Volkswagen Scirocco III': [13086, 'volkswagen/familia/scirocco'],
  'Honda S2000': [
    3,
    'Menos de 300 matriculados en España según MotorAdictos en 2015.',
    'https://www.motoradictos.com/antojo-de-roadster-honda-s2000/',
  ],
  'Tiger Super Six': [
    3,
    'Kit car de producción artesanal. Valor editorial sin censo español.',
    'https://www.eatoc.org.uk/model-s6.shtml',
  ],
  'Toyota Celica GT-i AT160': [3615, 'toyota/familia/celica'],
  'Toyota Yaris GR Sport': [146849, 'toyota/toyota-yaris'],
  'Audi A4 B7 S line': [59125, 'audi/a4'],
  'Audi A3': [67752, 'audi/a3'],
  'Honda Civic FK6': [6092, 'honda/civic'],
  'Toyota Yaris': [146849, 'toyota/toyota-yaris'],
  'Ford Fiesta MK6': [223872, 'ford/fiesta'],
  'Mazda MX-5 NB': [3407, 'mazda/mazda-mx-5'],
  'Lexus IS200': [492, 'lexus/lexus-is200'],
  'BMW E46 M57 330d': [1354, 'bmw/familia/330d'],
  'Volkswagen Golf MK7.5': [388644, 'volkswagen/golf'],
  'BMW E92': [86, 'bmw/familia/330xd'],
  'BMW E46 Compact': [4783, 'bmw/familia/320td'],
  'Volkswagen Golf 7.5 GTI': [1165, 'volkswagen/golf-gti'],
  'Mazda MX5 NB': [3407, 'mazda/mazda-mx-5'],
  'BMW E39': [944, 'bmw/familia/520i'],
  'Mazda RX7 FD3S': [
    3,
    'Reino Unido · 168 con licencia bajo RX-7 en el cuarto trimestre de 2025. Incluye otras generaciones.',
    'https://www.howmanyleft.co.uk/vehicle/mazda_rx-7',
  ],
  'Renault Clio': [480764, 'renault/familia/clio'],
  'Mazda MX-5 ND1': [3407, 'mazda/mazda-mx-5'],
  'Mercedes-Benz C200 Kompressor Sportcoupé': [
    137,
    'mercedes-benz/c-200-kompressor',
  ],
  'Mazda MX5 NB2': [3407, 'mazda/mazda-mx-5'],
  'Ford Mustang S197': [3407, 'ford/familia/mustang'],
  'Mazda 3': [39347, 'mazda/familia/3'],
  'Toyota GR Yaris': [1156, 'toyota/toyota-gr-yaris'],
  'Volkswagen Golf': [388644, 'volkswagen/golf'],
  'Toyota Celica AT200': [3615, 'toyota/familia/celica'],
  'Toyota Paseo': [81, 'toyota/familia/paseo'],
  'Hyundai i20 N': [1480, 'hyundai/i20-n'],
};
const clean = (s: string) => fold(s).replace(/[^a-z0-9]/g, '');
const index = new Map(
  Object.entries(data).map(([name, value]) => [clean(name), value]),
);
export function edition(c: Car) {
  let name = c.brand + ' ' + c.model;
  if (clean(name) === 'bmwe46') name += ' ' + c.engine;
  const row = index.get(clean(name));
  const count = row?.[0] ?? 0;
  const tier = !row
    ? 0
    : row.length === 3
      ? row[0]
      : count < 300
        ? 3
        : count < 2500
          ? 2
          : count < 20000
            ? 1
            : 0;
  const source = !row
    ? ''
    : row.length === 3
      ? row[2]
      : 'https://gasolinabarata.info/vehiculos/' + row[1] + '/';
  const detail = !row
    ? 'Edición base provisional · modelo pendiente de documentar.'
    : row.length === 3
      ? row[1]
      : 'España · septiembre de 2026 · ' +
        count.toLocaleString('es-ES') +
        ' en la referencia ' +
        row[1].replace('/familia/', '/').replace('/', ' · ').toUpperCase() +
        '. Puede agrupar versiones o excluir otras denominaciones.';
  return {
    tier,
    source,
    reason:
      (['bmwf36', 'bmwe92', 'bmwe39'].includes(clean(name))
        ? 'Versión estimada a partir del motor declarado. '
        : '') + detail,
    rarity: ['Común', 'Rara', 'Épica', 'Legendaria'][tier],
    color: ['#c9d2e3', '#71caff', '#d197ff', '#ffd26a'][tier],
  };
}
