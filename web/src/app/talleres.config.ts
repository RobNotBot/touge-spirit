/**
 * Talleres afiliados al club.
 * Para añadir uno: añádelo aquí y en la tabla workshops de supabase/schema.sql
 * (mismo id), si no, no admitirá reseñas.
 * Solo se publican los teléfonos de contacto que el propio taller da para pedir cita.
 */
export interface Workshop {
  id: string;
  name: string;
  /** Pueblo o zona. */
  area: string;
  address?: string;
  /** Lo que se busca en Google Maps para "Cómo llegar". */
  mapsQuery: string;
  /** Teléfono tal y como se muestra (se llama con +34). */
  phone?: string;
  /** Número de WhatsApp con prefijo, solo dígitos (p. ej. 34600000000). */
  whatsapp?: string;
  /** Usuario de Instagram, sin @. */
  instagram?: string;
  /** Cómo pedir cita. */
  booking: string;
}

export const WORKSHOPS: Workshop[] = [
  {
    id: 'talleres-a-padilla',
    name: 'Talleres A. Padilla',
    area: 'Almería',
    mapsQuery: 'Talleres A. Padilla Almería',
    phone: '653 99 72 94',
    booking: 'Pide cita por teléfono.',
  },
  {
    id: 'cda-sport-service',
    name: 'CDA Sport Service',
    area: 'Huércal de Almería',
    address: 'Calle el Olivo, 4 · 04230 Huércal de Almería',
    mapsQuery: 'Calle el Olivo 4, 04230 Huércal de Almería',
    phone: '661 54 53 12',
    whatsapp: '34661545312',
    instagram: 'cda_sport_service',
    booking: 'Pide cita por mensaje directo en Instagram o por WhatsApp.',
  },
];

/** Tipos de servicio del formulario (los mismos que admite supabase/schema.sql). */
export const REVIEW_SERVICES: { id: string; label: string }[] = [
  { id: 'mantenimiento', label: 'Mantenimiento / revisión' },
  { id: 'reparacion', label: 'Avería / reparación' },
  { id: 'diagnosis', label: 'Diagnosis / electrónica' },
  { id: 'frenos', label: 'Frenos' },
  { id: 'suspension', label: 'Suspensión / geometría' },
  { id: 'neumaticos', label: 'Neumáticos' },
  { id: 'escape', label: 'Escape' },
  { id: 'preparacion', label: 'Preparación / reprogramación' },
  { id: 'chapa', label: 'Chapa y pintura' },
  { id: 'estetica', label: 'Estética / detailing' },
  { id: 'itv', label: 'Pre-ITV / ITV' },
  { id: 'otro', label: 'Otro' },
];
