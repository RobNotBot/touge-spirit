import { ChangeDetectionStrategy, Component } from '@angular/core';
import { CONFIG } from '../../config';
import { Icon } from '../icon/icon';

/** Pie de página. */
@Component({
  selector: 'app-footer',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <footer class="footer">
      <div class="container footer__grid">
        <div class="footer__brand">
          <img src="img/logo-full.webp" alt="Touge Spirit — Almería Motor Club" width="900" height="472" loading="lazy">
          <p class="footer__motto">Respeta la carretera.<br>Disfruta del camino.</p>
        </div>
        <nav class="footer__nav" aria-label="Pie de página">
          <p class="footer__label">Explora</p>
          <a href="#garaje">The Garage</a>
          <a href="#rutas">Rutas</a>
          <a href="#pase">Pase de temporada</a>
          <a href="#apoya">Apoya el proyecto</a>
          <a href="#talleres">Servicios afiliados</a>
          <a href="#preparaciones">Preparaciones · GhostED</a>
          <a href="#reglamento">Reglamento</a>
          <a href="#comunidad">Comunidad</a>
        </nav>
        <div class="footer__note">
          <p class="footer__label">El garaje</p>
          <p>Las fichas y fotos las publican los propios miembros en el canal THE GARAGE. Si quieres corregir o retirar la tuya, avisa a un administrador.</p>
        </div>
      </div>
      @if (sponsor.url) {
        <div class="container footer__sponsor">
          <p class="footer__label">Patrocinador · スポンサー</p>
          <a class="sponsor" [href]="sponsor.url" target="_blank" rel="noopener">
            <span class="sponsor__text">Web hecha por <strong>{{ sponsor.name }}</strong></span>
            <span class="sponsor__url">{{ sponsorHost }} <i appIcon="external"></i></span>
          </a>
        </div>
      }
      <div class="container footer__bottom">
        <p>峠 Touge Spirit · Almería Motor Club · {{ year }} · <a class="footer__legal" href="/privacidad">Privacidad y aviso legal</a></p>
        <p class="footer__slogan">No races. Just drives.</p>
        <a href="#inicio" class="footer__top">Volver arriba <i appIcon="arrow-up"></i></a>
      </div>
    </footer>
  `,
})
export class Footer {
  protected readonly year = new Date().getFullYear();
  protected readonly sponsor = CONFIG.sponsor;
  protected readonly sponsorHost = CONFIG.sponsor.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
}
