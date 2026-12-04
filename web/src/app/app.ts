import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { About } from './components/about/about';
import { CarModal } from './components/car-modal/car-modal';
import { Community } from './components/community/community';
import { EventSection } from './components/event/event';
import { Footer } from './components/footer/footer';
import { Garage } from './components/garage/garage';
import { Hero } from './components/hero/hero';
import { Lightbox } from './components/lightbox/lightbox';
import { MyGarage } from './components/my-garage/my-garage';
import { Nav } from './components/nav/nav';
import { Pass } from './components/pass/pass';
import { RoutesSection } from './components/routes-section/routes-section';
import { Rules } from './components/rules/rules';
import { Support } from './components/support/support';
import { Talleres } from './components/talleres/talleres';
import { AccountGarageService } from './services/account-garage.service';
import { ScrollService } from './services/scroll.service';
import { UiService } from './services/ui.service';

/** Página única de Touge Spirit: cada sección es un componente. */
@Component({
  selector: 'app-root',
  imports: [Nav, Hero, EventSection, About, Garage, RoutesSection, Pass, Support, Talleres, Rules, Community, Footer, CarModal, Lightbox, MyGarage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="skip-link" href="#main">Saltar al contenido</a>
    <app-nav />
    <main id="main">
      <app-hero />
      <app-event />
      <app-about />
      <app-garage ngSkipHydration />
      <app-routes-section />
      <app-pass ngSkipHydration />
      <app-support ngSkipHydration />
      <app-talleres ngSkipHydration />
      <app-rules />
      <app-community />
    </main>
    <app-footer />
    <app-car-modal />
    <!-- "Mi garaje" (y su herramienta de matrículas) se descarga solo la primera vez que se abre -->
    @defer (when account.open()) { <app-my-garage /> }
    <app-lightbox />
    <div class="toast" role="status" aria-live="polite" [class.is-visible]="ui.toastVisible()">{{ ui.toastMessage() }}</div>
  `,
})
export class App {
  protected readonly ui = inject(UiService);
  protected readonly account = inject(AccountGarageService);
  // Instancia el servicio de navegación desde el arranque (gestiona los enlaces #seccion)
  private readonly scroll = inject(ScrollService);
}
