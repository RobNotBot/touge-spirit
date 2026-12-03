import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RevealDirective } from '../../directives/reveal.directive';

/** Reglamento oficial del grupo, en desplegables. */
@Component({
  selector: 'app-rules',
  imports: [RevealDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="section rules" id="reglamento" aria-labelledby="rules-title">
      <div class="container rules__grid">
        <header class="rules__head reveal">
          <p class="section-head__num">ルール</p>
          <h2 id="rules-title" class="section-head__title">Reglamento <em>oficial</em></h2>
          <blockquote class="rules__quote">Si tenemos edad para conducir, también tenemos edad para entender y respetar unas normas básicas.</blockquote>
          <p class="rules__note">Quien quiera formar parte de Touge Spirit deberá respetar estas normas. Quien no esté de acuerdo tiene total libertad para buscar otro grupo.</p>
        </header>

        <div class="accordion reveal">
          @for (rule of rules; track rule.title; let first = $first) {
            <details [open]="first">
              <summary><span class="acc__title">{{ rule.title }}</span><span class="acc__icon" aria-hidden="true"></span></summary>
              <ul>
                @for (item of rule.items; track item) {
                  <li>{{ item }}</li>
                }
              </ul>
            </details>
          }
        </div>
      </div>
    </section>
  `,
})
export class Rules {
  protected readonly rules = [
    {
      title: 'Circulación',
      items: [
        'Prohibido adelantar al coche que encabeza la ruta.',
        'Respetar el orden del grupo, salvo cambios acordados y seguros.',
        'Circular por la derecha cuando corresponda, sin ocupar varios carriles.',
        'Mantener siempre la distancia de seguridad.',
      ],
    },
    {
      title: 'Organización',
      items: [
        'Respetar los horarios y puntos de encuentro.',
        'Si alguien se retrasa, el grupo no tiene obligación de esperar.',
        'Si nos separamos, nos reagrupamos en un lugar seguro. Nada de correr para alcanzar al resto.',
      ],
    },
    {
      title: 'Comportamiento',
      items: [
        'A los puntos de encuentro se llega tranquilo y se sale tranquilo.',
        'Nada de derrapes, acelerones para llamar la atención o espectáculos.',
        'Respetar a vecinos, establecimientos y demás conductores.',
        'Nada de conflictos, provocaciones ni faltas de respeto.',
      ],
    },
    {
      title: 'Responsabilidad',
      items: [
        'Cada conductor es responsable de su vehículo y su conducción.',
        'Las conductas peligrosas o las faltas de respeto podrán suponer la expulsión del grupo.',
      ],
    },
    {
      title: 'Piques y competiciones',
      items: [
        'También habrá momentos para picarnos entre nosotros y disfrutar de la competición.',
        'Los retos se organizarán previamente, estableciendo las condiciones y normas correspondientes.',
        'No se permite adelantar al vehículo de delante para ganar posiciones durante las rutas. En los retos se respetará igualmente el formato sin adelantamientos, cuando así se haya establecido.',
        'Quedan prohibidas las carreras improvisadas durante los desplazamientos del grupo.',
      ],
    },
    {
      title: 'Inicio del tramo',
      items: [
        'El coche guía se coloca en el punto de salida y enciende las cuatro luces de emergencia durante 10 segundos para avisar del inicio del tramo.',
        'Pasados los 10 segundos, apaga las luces y comienza su recorrido.',
        'El siguiente vehículo, una vez haya salido el de delante, ocupa la misma posición, enciende las emergencias, espera 10 segundos y sale.',
        'El procedimiento se repite con todos los vehículos, dejando un margen entre cada participante.',
        'Prohibido adelantar al vehículo de delante durante el tramo. Los 10 segundos de separación no sustituyen la distancia de seguridad.',
      ],
    },
  ];
}
