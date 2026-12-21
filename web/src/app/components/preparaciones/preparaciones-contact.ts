export const GHOSTED_WHATSAPP = '34685204550';

export interface PreparationRequest {
  name: string;
  vehicle: string;
  service: string;
  budget: string;
  project: string;
}

export function preparationWhatsApp(request: PreparationRequest): string {
  const clean = (value: string) => value.trim();
  const message = [
    '¡Buenas, GhostED! He visto el servicio de gestión de preparaciones (40 €) en la web de Touge Spirit y me gustaría consultarte mi proyecto.',
    '',
    'Nombre: ' + clean(request.name),
    'Vehículo: ' + clean(request.vehicle),
    'Servicio: ' + clean(request.service),
    'Presupuesto aproximado: ' + (clean(request.budget) || 'Por definir'),
    '',
    'Mi proyecto:',
    clean(request.project),
  ].join('\n');
  return 'https://wa.me/' + GHOSTED_WHATSAPP + '?text=' + encodeURIComponent(message);
}

export const QUICK_CONTACT = 'https://wa.me/' + GHOSTED_WHATSAPP + '?text=' +
  encodeURIComponent('¡Buenas, GhostED! Vengo de la web de Touge Spirit y me gustaría informarme sobre la gestión de preparaciones por 40 €.');

