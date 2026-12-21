import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { Icon } from '../icon/icon';
import { preparationWhatsApp, QUICK_CONTACT } from './preparaciones-contact';

@Component({
  selector: 'app-preparaciones',
  imports: [Icon],
  templateUrl: './preparaciones.html',
  styleUrl: './preparaciones.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Preparaciones {
  protected readonly quickContact = QUICK_CONTACT;
  protected readonly error = signal('');
  protected readonly services = [
    { icon: 'wrench', title: 'Mecánica y rendimiento', description: 'Motor, escape, frenos, suspensión y mantenimiento.' },
    { icon: 'car-side', title: 'Chapa, pintura y estética', description: 'Restauración, carrocería, llantas y modificaciones visuales.' },
    { icon: 'magnifying-glass', title: 'Piezas y proveedores', description: 'Búsqueda de recambios nuevos o usados y comprobación de compatibilidad.' },
    { icon: 'book', title: 'Homologaciones e ITV', description: 'Consulta con profesionales para valorar la legalización de las reformas.' },
    { icon: 'tag', title: 'Presupuestos y descuentos', description: 'Comparación de ofertas y negociación a través de nuestros contactos.' },
    { icon: 'calendar', title: 'Coordinación y seguimiento', description: 'Contacto con talleres, proveedores y organización de los trabajos.' },
  ] as const;

  protected submit(event: Event): void {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const get = (name: string) => String(data.get(name) ?? '').trim();
    const request = {
      name: get('name'),
      vehicle: get('vehicle'),
      service: get('service'),
      budget: get('budget'),
      project: get('project'),
    };

    if (!request.name || !request.vehicle || !request.service || !request.project) {
      this.error.set('Completa tu nombre, vehículo, servicio y descripción del proyecto.');
      return;
    }
    this.error.set('');
    // No guardamos los datos ni enviamos mensajes automáticamente. El usuario confirma en WhatsApp.
    window.location.assign(preparationWhatsApp(request));
  }
}

