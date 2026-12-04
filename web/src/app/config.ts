/**
 * Ajustes editables de la web de Touge Spirit.
 * Si se deja vacío whatsappCommunity, los botones "Únete" llevan a la sección
 * de comunidad y se muestra el aviso de pedir el enlace.
 */
export const CONFIG = {
  /** Enlace de invitación a la comunidad de WhatsApp (https://chat.whatsapp.com/…) */
  whatsappCommunity: 'https://chat.whatsapp.com/JRvbCxQHkvS97uoAjH0L6j',
  /**
   * Grupo de WhatsApp de THE GARAGE. Al aprobar un coche, el admin tiene un botón que copia
   * el anuncio y abre este grupo para pegarlo (WhatsApp no permite publicar en grupos de forma automática).
   */
  garageGroup: 'https://chat.whatsapp.com/HYdLJNwb3PTDWI6COB9Dsk',
  /** Usuario de Instagram del club, sin @ */
  instagram: 'tougespiritcrew',
  /** Días que una ficha del garaje se marca como "Nuevo" */
  newBadgeDays: 10,
  /** Fichas que se muestran en el garaje antes de pulsar "Ver más" */
  garagePageSize: 16,
  /** Patrocinador que aparece en el pie (autor de la web). Deja url vacío para ocultarlo. */
  sponsor: { name: 'Somos Forma', url: 'https://somosforma.es/' },
  /**
   * Pase de temporada (cuentas y check-in): datos del proyecto de Supabase,
   * en Supabase → Project Settings → API. La "anon key" es pública por diseño
   * (la seguridad la ponen las reglas de supabase/schema.sql). Mientras estén
   * vacíos, la sección del pase muestra el sistema y "abre pronto".
   */
  supabase: { url: 'https://lrpshtsygwowxzcolexa.supabase.co', anonKey: 'sb_publishable_4FKaJNIDc1EgRafs_b5fzw_yzdH7Fpr' },
};

/** Atributos de los enlaces "Únete": WhatsApp si está configurado, si no la sección de comunidad. */
export const JOIN_LINK = CONFIG.whatsappCommunity
  ? { href: CONFIG.whatsappCommunity, target: '_blank', rel: 'noopener' }
  : { href: '#comunidad', target: null, rel: null };

export const INSTAGRAM_URL = CONFIG.instagram ? `https://www.instagram.com/${encodeURIComponent(CONFIG.instagram)}/` : '';
