/** Enlaces públicos y agrupación de los negocios afiliados. */
export type AffiliateGroup = 'chapa' | 'mecanica' | 'detailing' | 'otros';
export interface AffiliateBusiness { id: string; name: string; services?: string | null }

export const AFFILIATE_GROUPS = [
  { id: 'chapa', label: 'Chapa y pintura', icon: 'car-side' },
  { id: 'mecanica', label: 'Mecánica', icon: 'wrench' },
  { id: 'detailing', label: 'Detailing', icon: 'wind' },
  { id: 'otros', label: 'Otros servicios', icon: 'gears' },
] as const;

const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const compact = (text: string) => normalize(text).replace(/[^a-z0-9]/g, '');

export function affiliateId(shop: AffiliateBusiness): string {
  const identity = compact(shop.id + ' ' + shop.name);
  if (identity.includes('padilla')) return 'talleres-a-padilla';
  if (identity.includes('cdasportservice')) return 'cda-sport-service';
  if (identity.includes('ghosted')) return 'ghosted';
  return shop.id;
}

export function affiliateCategory(shop: AffiliateBusiness): AffiliateGroup {
  const id = affiliateId(shop);
  if (id === 'talleres-a-padilla') return 'chapa';
  if (id === 'cda-sport-service') return 'mecanica';
  if (id === 'ghosted') return 'detailing';
  const text = normalize(shop.name + ' ' + (shop.services ?? ''));
  if (/chapa|pintura|carroceria/.test(text)) return 'chapa';
  if (/detailing|detallado|lavado|limpieza/.test(text)) return 'detailing';
  if (/mecanica|motor|reparacion|neumaticos|frenos/.test(text)) return 'mecanica';
  return 'otros';
}

export const affiliateHash = (id: string) => '#servicio/' + encodeURIComponent(id);
export const affiliateUrl = (id: string) => 'https://touge-spirit.vercel.app/' + affiliateHash(id);
export const affiliateWhatsApp = (id: string, name: string) =>
  'https://wa.me/?text=' + encodeURIComponent('Te paso la ficha de ' + name + ', servicio afiliado de Touge Spirit:\n' + affiliateUrl(id));
