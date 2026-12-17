export const pins = [
  {level:5, name:'Reno de bronce', rank:'Común', color:'#ffb980', description:'El primer reno del convoy abre la temporada de invierno en Touge Spirit.'},
  {level:10, name:'Nariz de rubí', rank:'Rara', color:'#6cd8ff', description:'Su nariz roja guía al convoy en las noches de diciembre. Ya has recorrido medio pase.'},
  {level:15, name:'Dulce Navidad', rank:'Épica', color:'#d3a6ff', description:'Un bastón de caramelo por cada curva compartida. Ya solo quedan cinco niveles para completar el pase.'},
  {level:20, name:'Temporada 1', rank:'Legendaria', color:'#ffdd7c', description:'La montaña dorada conmemora el final del primer pase de Touge Spirit. A partir de aquí empieza el sobrepase.'}
];
const leader = {level:-1, name:'Líder de convoy', rank:'Legendaria', color:'#ffda80', description:'Marcas el ritmo, miras por el retrovisor y te aseguras de que nadie se quede atrás. El convoy llega unido gracias a ti.'};
const veteran = {level:0, name:'Veterano del Touge', rank:'Épica', color:'#d3a6ff', description:'Diez actividades en una temporada. Estos galones reconocen tu constancia y los kilómetros compartidos con el club.'};
const developer = {level:-2, name:'Desarrollador web', rank:'Exclusiva', color:'#ffce69', description:'Reconoce a quienes hacen posible la web de Touge Spirit.'};
const administrator = {level:-3, name:'Administrador', rank:'Exclusiva', color:'#ffce69', description:'Reconoce a quienes cuidan y administran la comunidad de Touge Spirit.'};
export type SeasonPin = typeof pins[number];

export function seasonPin(name?: string | null, season?: string) {
  if (season === 'Equipo Touge Spirit') {
    if (name === 'Desarrollador web') return developer;
    if (name === 'Administrador') return administrator;
    return undefined;
  }
  if (/^insignia l[ií]der$/i.test(name?.trim() ?? '')) return leader;
  if (/^insignia veterano$/i.test(name?.trim() ?? '')) return veteran;
  if (!/^temporada\s*1$/i.test(season?.trim() ?? '')) return;
  const match = name?.trim().match(/^insignia\s+lvl\.?\s*(5|10|15|20)$/i);
  return match ? pins.find(p => p.level === Number(match[1])) : undefined;
}
