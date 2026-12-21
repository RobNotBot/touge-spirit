import { NgTemplateOutlet } from '@angular/common';
import { PassService } from './services/pass.service';
import { Cards } from './cards';
import { Dealer } from './components/dealer/dealer';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { About } from './components/about/about';
import { CarModal } from './components/car-modal/car-modal';
import { Community } from './components/community/community';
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
import { Preparaciones } from './components/preparaciones/preparaciones';
import { AccountGarageService } from './services/account-garage.service';
import { ScrollService } from './services/scroll.service';
import { UiService } from './services/ui.service';

/** Página única de Touge Spirit: cada sección es un componente. */
@Component({
  selector: 'app-root',
  imports: [Cards, Dealer, NgTemplateOutlet, Nav, Hero, About, Garage, RoutesSection, Pass, Support, Talleres, Preparaciones, Rules, Community, Footer, CarModal, Lightbox, MyGarage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: ['.dealer-teaser-slot { display: contents; } main.view-service > :not(#talleres), main.view-album > :not(app-routes-section) { display: none !important; }'],
  template: `
    <a class="skip-link" href="#main">Saltar al contenido</a>
    <app-nav (openDealer)="dealer.open()" />
    <app-dealer #dealer />
    <main id="main" [class.view-profile]="scroll.profilePage()" [class.view-service]="!!scroll.serviceId()" [class.view-album]="!!scroll.galleryId()">
      <app-hero />
      <app-garage ngSkipHydration />
      <section id="cartas" tabindex="-1" aria-label="Cartas del club">
        @defer (on viewport) { @for (uid of [session.userId()]; track uid) { <app-cards /> } }
        @placeholder { <div class="container" style="min-height:18rem;padding-block:4rem">Cartas del club</div> }
        @error { <p class="container">No se pudo cargar el juego. Recarga la página para volver a intentarlo.</p> }
      </section>
      @if(!scroll.profilePage()) { <div class="dealer-teaser-slot"><ng-container [ngTemplateOutlet]="dealer.teaser() ?? null" /></div> }
      <app-routes-section ngSkipHydration />
      <app-pass ngSkipHydration />
      <section id="talleres" tabindex="-1" aria-label="Servicios afiliados">
        @defer (on immediate) { <app-talleres /> }
        @placeholder { <div class="container" style="min-height:12rem;padding-block:4rem">Servicios afiliados</div> }
      </section>
      <section id="preparaciones" tabindex="-1" aria-label="Gestión de preparaciones GhostED">
        @defer (on immediate) { <app-preparaciones /> }
        @placeholder { <div class="container" style="min-height:12rem;padding-block:4rem">Preparaciones · GhostED</div> }
      </section>
      <app-rules />
      <app-about />
      <app-community />
      <app-support ngSkipHydration />
    </main>
    <app-footer [hidden]="scroll.profilePage() || !!scroll.serviceId() || !!scroll.galleryId()" />
    <app-car-modal />
    <!-- "Mi garaje" (y su herramienta de matrículas) se descarga solo la primera vez que se abre -->
    @defer (when account.open()) { <app-my-garage /> }
    <app-lightbox />
    <div class="toast" role="status" aria-live="polite" [class.is-visible]="ui.toastVisible()">{{ ui.toastMessage() }}</div>
  `,
})
export class App {
  protected readonly session = inject(PassService);
  protected readonly ui = inject(UiService);
  protected readonly account = inject(AccountGarageService);
  // Instancia el servicio de navegación desde el arranque (gestiona los enlaces #seccion)
  protected readonly scroll = inject(ScrollService);
}
