import { ChangeDetectionStrategy, Component } from '@angular/core';
import { Icon, IconName } from '../icon/icon';
import { JOIN_LINK } from '../../config';
import { RevealDirective } from '../../directives/reveal.directive';
import { TiltDirective } from '../../directives/tilt.directive';

/** Próximo evento: exposición navideña (pendiente de autorización del Ayuntamiento). */
@Component({
  selector: 'app-event',
  imports: [Icon, RevealDirective, TiltDirective],
  templateUrl: './event.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EventSection {
  protected readonly join = JOIN_LINK;
  protected readonly plan: { icon: IconName; title: string; text: string }[] = [
    { icon: 'tree', title: 'Coches decorados', text: 'Cada participante aporta, como mínimo, un detalle navideño. No hace falta gastarse mucho.' },
    { icon: 'music', title: 'Música navideña', text: 'Con los equipos de sonido de nuestros coches o los del Ayuntamiento, si están disponibles.' },
    { icon: 'candy-cane', title: 'Chuches para los peques', text: 'Bolsas envasadas individualmente, siempre que nos lo autoricen.' },
    { icon: 'flag-checkered', title: 'Bandera oficial', text: 'Estrenamos la bandera de Touge Spirit.' },
  ];
  /** Estado de la organización: done = hecho, current = en curso */
  protected readonly timeline = [
    { text: 'Propuesta enviada al Ayuntamiento', state: 'done' },
    { text: 'Esperando respuesta municipal', state: 'current' },
    { text: 'Fecha y lugar confirmados', state: '' },
    { text: 'Exposición navideña', state: '' },
  ];
}
