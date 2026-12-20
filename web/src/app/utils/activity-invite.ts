import type { PassRoute } from '../services/pass-api';

const dateFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Madrid' });
const checkinFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });

export function activityInvite(r: PassRoute, origin: string, typeLabel: string = r.kind): string {
  const lines = [
    '🏁 *TOUGE SPIRIT*',
    '',
    '¡Apúntate a nuestra próxima actividad!',
    `*«${r.title}»*`,
    '',
    `📅 Fecha: ${dateFmt.format(new Date(r.date + 'T12:00:00Z'))}`,
    `🚗 Tipo: ${typeLabel}`,
  ];
  if (r.destination) lines.push(`📍 Destino: ${r.destination}`);
  if (r.meeting_point) lines.push(`📌 Punto de encuentro: ${r.meeting_point}`);
  if (r.meeting_time) lines.push(`🕒 Hora de encuentro: ${r.meeting_time}`);
  if (r.opens && r.closes) lines.push(`🎫 Check-in QR: ${checkinFmt.format(new Date(r.opens))} → ${checkinFmt.format(new Date(r.closes))}`);
  if (r.counts && r.xp) lines.push(`⭐ Recompensa: +${r.xp} XP`);
  if (r.description) lines.push('', r.description);
  lines.push('', '👉 Inscríbete desde aquí:', `${origin}/#ruta-${r.id}`, '', '¡Nos vemos en la próxima actividad! 🏁');
  return lines.join('\n');
}
