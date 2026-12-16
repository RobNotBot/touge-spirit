import { edition } from '../../edition';
import { FounderBadge } from '../founder-badge/founder-badge';
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Icon, type IconName } from '../icon/icon';
import { Car, ORIGIN_LABEL, cvText, dateFmt, parseDay, photoUrl } from '../../models';
import { AccountGarageService } from '../../services/account-garage.service';
import { GarageService } from '../../services/garage.service';
import { PassService } from '../../services/pass.service';
import { ScrollService } from '../../services/scroll.service';

const BASE_TITLE = 'Touge Spirit · Almería Motor Club';
type Tab = 'ficha' | 'tecnica' | 'mecanica';
const yt = (q: string) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
const google = (q: string) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;
const STOCK_TEXT = /^(stock|de serie|ninguna|nada|naita)\.?$/i;

/** Ficha de un coche del garaje. Enlace directo: #coche/<id>. */
@Component({
  selector: 'app-car-modal',
  imports: [FounderBadge, Icon],
  templateUrl: './car-modal.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:hashchange)': 'fromHash()' },
})
export class CarModal {
  protected readonly garage = inject(GarageService);
  protected readonly pass = inject(PassService);
  private readonly account = inject(AccountGarageService);
  private readonly isBrowser = inject(ScrollService).isBrowser;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly closeBtn = viewChild<ElementRef<HTMLButtonElement>>('closeBtn');

  protected readonly edition = edition;
  protected readonly car = this.garage.selected;
  protected readonly photoIndex = signal(0);
  protected readonly photo = computed(() => this.car()?.photos[this.photoIndex()] ?? null);
  protected readonly nav = computed(() => (this.car() ? this.garage.neighbours() : { hasPrev: false, hasNext: false }));
  protected readonly originLabel = ORIGIN_LABEL;
  protected readonly url = photoUrl;

  protected readonly cv = computed(() => (this.car() ? cvText(this.car()!) : ''));
  protected readonly powerPct = computed(() => {
    const c = this.car();
    return c?.cv ? Math.min(100, Math.round((c.cv / this.garage.maxCv()) * 100)) : 0;
  });
  protected readonly specs = computed(() => {
    const c = this.car();
    if (!c) return [];
    return [
      c.year ? { k: 'Año', v: String(c.year) } : null,
      c.engine ? { k: 'Motor', v: c.engine } : null,
      { k: 'Fabricado en', v: c.madeIn ? `${c.madeIn} · ${ORIGIN_LABEL[c.origin]}` : ORIGIN_LABEL[c.origin] || c.origin },
      { k: 'Tipo', v: c.type === 'moto' ? 'Moto' : 'Coche' },
    ].filter((x): x is { k: string; v: string } => !!x);
  });
  protected readonly tabs: { id: Tab; label: string; jp: string }[] = [
    { id: 'ficha', label: 'Ficha', jp: '車' },
    { id: 'tecnica', label: 'Técnica', jp: '仕様' },
    { id: 'mecanica', label: 'Mecánica', jp: '整備' },
  ];
  protected readonly tab = signal<Tab>('ficha');
  /** Lo que el dueño puso en su ficha (motor, potencia, año). */
  protected readonly ownRows = computed(() => {
    const c = this.car();
    if (!c) return [];
    return [
      c.engine ? { k: 'Motor', v: c.engine } : null,
      c.cv ? { k: 'Potencia', v: `${cvText(c)} CV` } : null,
      c.year ? { k: 'Año', v: String(c.year) } : null,
    ].filter((x): x is { k: string; v: string } => !!x);
  });
  protected readonly specIcon: Record<string, IconName> = {
    Motor: 'gauge',
    Transmisión: 'gears',
    'Prestaciones y consumo': 'flag-checkered',
    'Dimensiones y peso': 'ruler',
    Chasis: 'car-side',
  };
  protected readonly km77Search = computed(() => {
    const c = this.car();
    return c ? google(`site:km77.com ${c.search || `${c.brand} ${c.model}`} datos`) : '';
  });
  protected sourceName(url: string) {
    try {
      const host = new URL(url).hostname.replace(/^www\./, '');
      return host === 'km77.com' ? 'km77' : /wikipedia/.test(host) ? 'Wikipedia' : host;
    } catch {
      return 'la fuente';
    }
  }
  protected readonly videoLinks = computed(() => {
    const c = this.car();
    if (!c) return [];
    const name = c.search || `${c.brand} ${c.model}`;
    const diesel = c.tech?.some((t) => t.k === 'Combustible' && /diésel/i.test(t.v));
    const topics = c.type === 'moto'
      ? ['Cambio de aceite y filtro', 'Engrase y tensado de cadena', 'Pastillas de freno', 'Bujías',
         ...(/carbur/i.test(c.engine) ? ['Sincronizar carburadores'] : []), 'Averías y problemas comunes']
      : ['Cambio de aceite y filtro', 'Pastillas y discos de freno', diesel ? 'Calentadores y filtro de gasoil' : 'Bujías y bobinas',
         'Filtro de aire y de habitáculo', 'Averías y problemas comunes', 'Diagnosis con OBD2'];
    return topics.map((t) => ({ label: t, url: yt(`${name} ${t.toLowerCase()}`) }));
  });
  protected readonly manualLinks = computed(() => {
    const c = this.car();
    if (!c) return [];
    const name = c.search || `${c.brand} ${c.model}`;
    return [
      { icon: 'book' as const, label: 'Manual del propietario', url: google(`${name} manual del propietario`) },
      { icon: 'wrench' as const, label: 'Mantenimiento e intervalos de revisión', url: google(`${name} mantenimiento intervalos revisión`) },
      { icon: 'comments' as const, label: 'Foros del modelo', url: google(`${name} foro`) },
    ];
  });
  protected readonly joined = computed(() => (this.car() ? dateFmt.format(parseDay(this.car()!.joined)) : ''));
  protected readonly showStockNote = computed(() => {
    const c = this.car();
    return !!c && c.stock === true && !!c.modsText && !STOCK_TEXT.test(c.modsText);
  });

  private touchX: number | null = null;
  private openedFromHash = false;

  constructor() {
    // Abrir/cerrar el diálogo según la ficha seleccionada
    effect(() => {
      const c = this.car();
      const dialog = this.dialog().nativeElement;
      if (!this.isBrowser) return;
      untracked(() => {
        if (c) {
          this.photoIndex.set(0);
          this.tab.set('ficha');
          history.replaceState(null, '', `#coche/${c.id}`);
          document.title = `${c.brand} ${c.model} · The Garage · Touge Spirit`;
          if (!dialog.open) dialog.showModal();
          setTimeout(() => this.closeBtn()?.nativeElement.focus());
        } else if (dialog.open) {
          dialog.close();
        }
      });
    });
    // Enlace directo: cuando llegan los datos, abrir la ficha de la URL
    effect(() => {
      if (this.isBrowser && this.garage.loaded() && !this.openedFromHash) {
        this.openedFromHash = true;
        untracked(() => this.fromHash());
      }
    });
  }

  protected fromHash() {
    const m = location.hash.match(/^#coche\/(.+)$/);
    if (m) {
      let id: string;
      try { id = decodeURIComponent(m[1]); }
      catch { this.garage.close(); return; }
      this.garage.open(id, true);
    } else this.garage.close(); // p. ej. botón "atrás" del móvil
  }

  /** Evento "close" del <dialog> (Escape, botón cerrar o clic fuera). */
  protected onClosed() {
    this.garage.close();
    history.replaceState(null, '', '#garaje');
    document.title = BASE_TITLE;
    const back = this.garage.returnFocus;
    if (back && document.contains(back)) back.focus({ preventScroll: true });
  }

  protected onDialogClick(e: MouseEvent) {
    if (e.target === this.dialog().nativeElement) this.close(); // clic en el fondo
  }

  /** ¿Se puede reclamar? Solo coches del canal que nadie ha reclamado aún, y con las cuentas abiertas. */
  protected readonly claimable = computed(() => {
    const c = this.car();
    return !!c && this.pass.status() === 'ready' && this.garage.staticCars().some((s) => s.id === c.id) && !this.account.isClaimed(c.id);
  });

  protected claim(id: string) {
    this.close();
    this.account.show(id);
  }

  protected close() {
    this.dialog().nativeElement.close();
  }

  protected step(dir: 1 | -1) {
    this.garage.step(dir);
  }

  protected onKey(e: KeyboardEvent) {
    if (e.key === 'ArrowRight') this.step(1);
    if (e.key === 'ArrowLeft') this.step(-1);
  }

  /** Pestañas accesibles: flechas, Inicio y Fin (sin pasar de coche). */
  protected onTabKey(e: KeyboardEvent) {
    const i = this.tabs.findIndex((t) => t.id === this.tab());
    const n = this.tabs.length;
    const keys: Record<string, number> = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 };
    const next = keys[e.key];
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    this.tab.set(this.tabs[next].id);
    document.getElementById(`cm-tab-${this.tabs[next].id}`)?.focus();
  }

  // Deslizar en móvil sobre la foto para pasar de ficha
  protected onTouchStart(e: TouchEvent) {
    this.touchX = e.touches[0].clientX;
  }
  protected onTouchEnd(e: TouchEvent) {
    if (this.touchX === null) return;
    const dx = e.changedTouches[0].clientX - this.touchX;
    this.touchX = null;
    if (Math.abs(dx) > 60) this.step(dx < 0 ? 1 : -1);
  }

  protected socials(c: Car) {
    return [
      ...(c.instagram || []).map((h) => ({ icon: 'instagram' as const, handle: h, url: `https://www.instagram.com/${encodeURIComponent(h)}/` })),
      ...(c.tiktok || []).map((h) => ({ icon: 'tiktok' as const, handle: h, url: `https://www.tiktok.com/@${encodeURIComponent(h)}` })),
    ];
  }
}
