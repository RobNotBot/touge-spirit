import { linkParts, onlyHttpsLinks } from './links';

describe('enlaces en textos de los miembros', () => {
  it('solo enlaza https y deja el resto como texto', () => {
    expect(linkParts('Reserva en https://taller.es/cita?a=1. O llama.')).toEqual([
      { text: 'Reserva en ', href: null },
      { text: 'https://taller.es/cita?a=1', href: 'https://taller.es/cita?a=1' },
      { text: '. O llama.', href: null },
    ]);
    for (const text of ['javascript:alert(1)', 'http://taller.es', '<img src=x onerror=alert(1)>', 'https://banco.es@malo.es/'])
      expect(linkParts(text).every((p) => p.href === null)).toBe(true);
    expect(linkParts(null)).toEqual([]);
  });

  it('no admite otros enlaces en la cita', () => {
    for (const text of ['Pide cita por teléfono, 9:00-14:00', 'https://www.taller.es/cita', '']) expect(onlyHttpsLinks(text)).toBe(true);
    for (const text of ['http://taller.es', 'www.taller.es', 'javascript:alert(1)', 'https://ok.es y http://malo.es', 'DATA:text/html,x'])
      expect(onlyHttpsLinks(text)).toBe(false);
  });
});
