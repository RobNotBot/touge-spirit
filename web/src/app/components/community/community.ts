import { ChangeDetectionStrategy, Component } from '@angular/core';
import { Icon, IconName } from '../icon/icon';
import { CONFIG, INSTAGRAM_URL, JOIN_LINK } from '../../config';
import { RevealDirective } from '../../directives/reveal.directive';

/** La comunidad: canales de WhatsApp y llamada a unirse. */
@Component({
  selector: 'app-community',
  imports: [Icon, RevealDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="section community" id="comunidad" aria-labelledby="community-title">
      <div class="container">
        <header class="section-head reveal">
          <p class="section-head__num">仲間</p>
          <h2 id="community-title" class="section-head__title">La <em>comunidad</em></h2>
          <p class="section-head__lead">Nos organizamos en una comunidad de WhatsApp con canales separados para que cada cosa esté en su sitio.</p>
        </header>

        <ul class="channels">
          @for (c of channels; track c.title) {
            <li class="channel reveal">
              <span class="channel__icon" aria-hidden="true"><i [appIcon]="c.icon"></i></span>
              <h3>{{ c.title }}</h3>
              <p class="channel__motto">{{ c.motto }}</p>
              <p>{{ c.text }}</p>
            </li>
          }
        </ul>

        <div class="join reveal">
          <div class="join__text">
            <h3>¿Te subes?</h3>
            <p>Buen rollo y respeto entre todos. Aquí venimos a compartir nuestra afición, no a competir por quién tiene el mejor coche.</p>
          </div>
          <div class="join__actions">
            @if (hasWhatsapp) {
              <a class="btn btn--primary btn--lg" [href]="join.href" target="_blank" rel="noopener"><i appIcon="whatsapp"></i><span>Únete por WhatsApp</span></a>
            } @else {
              <a class="btn btn--primary btn--lg" aria-disabled="true"><i appIcon="whatsapp"></i><span>Únete por WhatsApp</span></a>
              <p class="join__hint">Pide el enlace de invitación a cualquier miembro o administrador del club.</p>
            }
            @if (instagramUrl) {
              <a class="join__ig" [href]="instagramUrl" target="_blank" rel="noopener"><i appIcon="instagram"></i> <span>Síguenos en Instagram · &#64;{{ instagram }}</span></a>
            }
          </div>
        </div>
      </div>
    </section>
  `,
})
export class Community {
  protected readonly join = JOIN_LINK;
  protected readonly hasWhatsapp = !!CONFIG.whatsappCommunity;
  protected readonly instagram = CONFIG.instagram;
  protected readonly instagramUrl = INSTAGRAM_URL;
  protected readonly channels: { icon: IconName; title: string; motto: string; text: string }[] = [
    { icon: 'comments', title: 'Chat General', motto: 'Talk cars. Share passion.', text: 'El punto de encuentro: coches, modificaciones, mecánica, fotos, dudas y rutas o quedadas espontáneas.' },
    { icon: 'car-side', title: 'The Garage', motto: 'Every car has a story.', text: 'Cada miembro presenta su coche con la plantilla y una sola foto. Solo presentaciones: lo que se publica ahí aparece en esta web.' },
    { icon: 'route', title: 'Rutas Oficiales', motto: 'Drive together. Arrive together.', text: 'Canal oficial de rutas: destinos, puntos de encuentro, horarios, inscripciones y avisos. Solo publican los administradores.' },
    { icon: 'bullhorn', title: 'Comunicados', motto: 'Respect the road.', text: 'Lista de difusión para los comunicados oficiales, como la propuesta de la exposición navideña.' },
  ];
}
