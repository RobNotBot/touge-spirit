import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { RevealDirective } from '../../directives/reveal.directive';
import { GarageService } from '../../services/garage.service';
import type { CarPhoto, Review, ReviewMedia, Workshop } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';
import { SUPPORTER_COLOR } from '../../pass.config';
import { REVIEW_SERVICES, WORKSHOPS, type Workshop as StaticWorkshop } from '../../talleres.config';
import { Avatar } from '../avatar/avatar';
import { linkParts, onlyHttpsLinks } from '../../utils/links';
import { Icon } from '../icon/icon';
import { PlateTool, type ProcessedPhoto } from '../plate-tool/plate-tool';
import { ScrollService } from '../../services/scroll.service';
import { UiService } from '../../services/ui.service';
import { GHOSTED_WHATSAPP } from '../preparaciones/preparaciones-contact';
import { AFFILIATE_GROUPS, affiliateCategory, affiliateId, affiliateHash, affiliateUrl, affiliateWhatsApp } from './affiliate-services';

interface Msg { shop: string; ok: boolean; text: string }

const monthFmt = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' });
const dayFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
const avgFmt = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** Reseñas que se ven de cada taller antes de pulsar "Ver todas". */
const PREVIEW = 3;
const MAX_PHOTOS = 4;
const MAX_VIDEO_MB = 40;
const MAX_VIDEO_S = 90;

/** Talleres afiliados: contacto y reseñas de los miembros (con la cuenta del pase). */
@Component({
  selector: 'app-talleres',
  imports: [RevealDirective, Icon, PlateTool, Avatar],
  templateUrl: './talleres.html',
  styleUrl: './affiliate-services.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Talleres {
  protected readonly pass = inject(PassService);
  protected readonly scroll = inject(ScrollService);
  private readonly ui = inject(UiService);
  private readonly garage = inject(GarageService);
  private readonly host = inject(ElementRef<HTMLElement>);

  /** Fichas de la base de datos (editables por su propietario) o, mientras cargan, las de serie. */
  protected readonly shops = computed<Workshop[]>(() => {
    const db = this.pass.workshops().filter((w) => w.active || w.is_mine);
    return db.length ? db : WORKSHOPS.map(fromStatic);
  });
  protected readonly affiliateId = affiliateId;
  protected readonly affiliateHash = affiliateHash;
  protected readonly affiliateWhatsApp = affiliateWhatsApp;
  protected readonly hasGhosted = computed(() => this.shops().some(s => affiliateId(s) === 'ghosted'));
  protected readonly groups = computed(() => AFFILIATE_GROUPS.map(group => ({
    ...group, shops: this.shops().filter(s => affiliateCategory(s) === group.id),
  })).filter(group => group.id !== 'otros' || group.shops.length));
  protected readonly selectedShops = computed(() => this.shops().filter(s => affiliateId(s) === this.scroll.serviceId()));
  protected readonly selectedCategory = computed(() => {
    const shop = this.selectedShops()[0];
    const id = this.scroll.serviceId();
    const group = shop ? affiliateCategory(shop) : id === 'ghosted' ? 'detailing' : id === 'talleres-a-padilla' ? 'chapa' : id === 'cda-sport-service' ? 'mecanica' : 'otros';
    return AFFILIATE_GROUPS.find(x => x.id === group)?.label ?? 'Servicio afiliado';
  });
  protected readonly ghostedContact = 'https://wa.me/' + GHOSTED_WHATSAPP + '?text=' +
    encodeURIComponent('¡Buenas, GhostED! He visto tu ficha en Servicios afiliados de Touge Spirit y me gustaría consultar un servicio de detailing.');

  protected async copyAffiliate(id: string) {
    try {
      await navigator.clipboard.writeText(affiliateUrl(id));
      this.ui.toast('Enlace directo de la ficha copiado.');
    } catch { this.ui.toast('No se pudo copiar. Puedes compartir el enlace por WhatsApp.'); }
  }

  protected readonly supporterColor = SUPPORTER_COLOR;
  /** Reclamar un negocio, editar la ficha y responder reseñas. */
  protected readonly claimOpen = signal<string | null>(null);
  protected readonly editing = signal<Workshop | null>(null);
  protected readonly editPhotos = signal<CarPhoto[]>([]);
  protected readonly editQueue = signal<File[]>([]);
  protected readonly replyOpen = signal<string | null>(null);
  protected readonly services = REVIEW_SERVICES;
  protected readonly serviceLabel = Object.fromEntries(REVIEW_SERVICES.map((s) => [s.id, s.label]));
  protected readonly stars = [1, 2, 3, 4, 5];
  protected readonly preview = PREVIEW;
  /** Hasta este mes se puede elegir la visita (AAAA-MM). */
  protected readonly maxMonth = new Date().toISOString().slice(0, 7);

  protected readonly openForm = signal<string | null>(null);
  protected readonly expanded = signal<string[]>([]);
  protected readonly busy = signal(false);
  protected readonly msg = signal<Msg | null>(null);
  protected readonly rating = signal(0);
  protected readonly bodyLen = signal(0);
  /** Fotos y vídeo de la reseña que se está escribiendo. */
  protected readonly media = signal<ReviewMedia[]>([]);
  /** Fotos pendientes de pasar por la herramienta de matrículas. */
  protected readonly queue = signal<File[]>([]);
  protected readonly uploading = signal<string | null>(null);
  protected readonly maxPhotos = MAX_PHOTOS;
  /** Subidas de esta edición (se borran si se cancela). */
  private uploaded = new Set<string>();
  protected readonly photoCount = computed(() => this.media().filter((m) => m.type === 'photo').length);
  protected readonly hasVideo = computed(() => this.media().some((m) => m.type === 'video'));

  /** Sugerencias para el campo "Tu coche": los coches del garaje. */
  protected readonly carNames = computed(() =>
    [...new Set(this.garage.cars().map((c) => `${c.brand} ${c.model}`.trim()))].sort((a, b) => a.localeCompare(b, 'es')),
  );

  protected readonly byShop = computed(() => {
    const map: Record<string, { list: Review[]; avg: number; count: number; mine: Review | null }> = {};
    for (const s of this.shops()) {
      const list = this.pass.reviews().filter((r) => r.workshopId === s.id);
      const visible = list.filter((r) => !r.isHidden);
      const avg = visible.length ? visible.reduce((t, r) => t + r.rating, 0) / visible.length : 0;
      map[s.id] = { list, avg, count: visible.length, mine: list.find((r) => r.isMine) ?? null };
    }
    return map;
  });

  constructor() {
    // Las reseñas viven en el mismo backend que el pase: se conecta al acercarse.
    afterNextRender(() => {
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          void this.pass.start();
        }
      }, { rootMargin: '800px 0px' });
      io.observe(this.host.nativeElement);
    });
  }

  protected avgText(n: number) {
    return avgFmt.format(n);
  }

  protected mapsUrl(s: Workshop) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.maps_query || `${s.name} ${s.area ?? ''}`)}`;
  }

  protected readonly linkParts = linkParts;

  protected telUrl(s: Workshop) {
    return `tel:+34${(s.phone ?? '').replace(/\D/g, '')}`;
  }

  protected whenText(r: Review) {
    return r.visitedOn ? `Visita: ${monthFmt.format(new Date(`${r.visitedOn}T12:00:00`))}` : dayFmt.format(new Date(r.createdAt));
  }

  protected edited(r: Review) {
    return +new Date(r.updatedAt) - +new Date(r.createdAt) > 60_000;
  }

  protected shown(id: string) {
    const list = this.byShop()[id].list;
    return this.expanded().includes(id) ? list : list.slice(0, PREVIEW);
  }

  protected toggleAll(id: string) {
    this.expanded.update((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  protected toggleForm(id: string) {
    void this.discardUploads();
    if (this.openForm() === id) {
      this.openForm.set(null);
      return;
    }
    const mine = this.byShop()[id].mine;
    this.rating.set(mine?.rating ?? 0);
    this.bodyLen.set(mine?.body.length ?? 0);
    this.media.set([...(mine?.media ?? [])]);
    this.queue.set([]);
    this.removedSaved = [];
    this.msg.set(null);
    this.openForm.set(id);
  }

  // ------------------------------------------------------------ Fotos y vídeo

  /** Archivos ya guardados que se han quitado en esta edición (se borran al guardar). */
  private removedSaved: string[] = [];

  /** Fotos primero y el vídeo al final (ocupa todo el ancho). */
  protected ordered(media: ReviewMedia[]) {
    return [...media.filter((m) => m.type === 'photo'), ...media.filter((m) => m.type === 'video')];
  }

  protected mediaPhotoUrl(m: ReviewMedia, size: 640 | 1400) {
    return this.pass.photoUrl(m.src, size);
  }

  protected mediaVideoUrl(m: ReviewMedia) {
    return this.pass.videoUrl(m.src);
  }

  protected async onFiles(e: Event, shop: string) {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    const images = files.filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
    const videos = files.filter((f) => f.type.startsWith('video/'));
    const room = MAX_PHOTOS - this.photoCount() - this.queue().length;
    if (images.length > room) this.msg.set({ shop, ok: false, text: `Como máximo ${MAX_PHOTOS} fotos por reseña.` });
    this.queue.update((q) => [...q, ...images.slice(0, Math.max(0, room))]);
    if (videos.length) await this.addVideo(videos[0], shop);
  }

  private async addVideo(file: File, shop: string) {
    if (this.hasVideo()) return this.msg.set({ shop, ok: false, text: 'Solo un vídeo por reseña. Quita el que hay para cambiarlo.' });
    if (file.size > MAX_VIDEO_MB * 1024 * 1024) return this.msg.set({ shop, ok: false, text: `El vídeo pesa demasiado: máximo ${MAX_VIDEO_MB} MB.` });
    const seconds = await this.duration(file);
    if (seconds > MAX_VIDEO_S + 0.5) return this.msg.set({ shop, ok: false, text: `El vídeo dura demasiado: máximo ${MAX_VIDEO_S} segundos.` });
    this.uploading.set('Subiendo vídeo…');
    try {
      const r = await this.pass.uploadVideo(file);
      if (r.error || !r.src) return this.msg.set({ shop, ok: false, text: r.error ?? 'No se ha podido subir el vídeo.' });
      this.uploaded.add(r.src);
      this.media.update((m) => [...m, { type: 'video', src: r.src! }]);
    } finally {
      this.uploading.set(null);
    }
  }

  private duration(file: File) {
    return new Promise<number>((resolve) => {
      const v = document.createElement('video');
      const url = URL.createObjectURL(file);
      v.preload = 'metadata';
      v.onloadedmetadata = () => { URL.revokeObjectURL(url); resolve(v.duration || 0); };
      v.onerror = () => { URL.revokeObjectURL(url); resolve(0); }; // si el navegador no lo lee, que decida el servidor
      v.src = url;
    });
  }

  protected async onProcessed(p: ProcessedPhoto, shop: string) {
    this.uploading.set('Subiendo foto…');
    try {
      const r = await this.pass.uploadPhoto({ 640: p[640], 1400: p[1400] }, 'reviews');
      if (r.error || !r.src) return this.msg.set({ shop, ok: false, text: r.error ?? 'No se ha podido subir la foto.' });
      this.uploaded.add(r.src);
      this.media.update((m) => [...m, { type: 'photo', src: r.src!, w: p.w, h: p.h, color: p.color }]);
      this.queue.update((q) => q.slice(1));
    } finally {
      this.uploading.set(null);
    }
  }

  protected skipPhoto() {
    this.queue.update((q) => q.slice(1));
  }

  protected removeMedia(i: number) {
    const m = this.media()[i];
    this.media.update((list) => list.filter((_, j) => j !== i));
    if (this.uploaded.delete(m.src)) void this.pass.removePhotos([m.src]);
    else this.removedSaved.push(m.src);
  }

  private async discardUploads() {
    if (this.uploaded.size) await this.pass.removePhotos([...this.uploaded]);
    this.uploaded.clear();
  }

  protected async onSubmit(e: Event, shop: string) {
    e.preventDefault();
    const data = new FormData(e.target as HTMLFormElement);
    const get = (k: string) => String(data.get(k) ?? '').trim();
    if (!this.rating()) {
      this.msg.set({ shop, ok: false, text: 'Elige una nota de 1 a 5 estrellas.' });
      return;
    }
    if (this.queue().length || this.uploading()) {
      this.msg.set({ shop, ok: false, text: 'Espera a que terminen de subirse las fotos (o descarta las pendientes).' });
      return;
    }
    const month = get('visited');
    this.busy.set(true);
    try {
      const r = await this.pass.saveReview({
        workshopId: shop,
        car: get('car'),
        service: get('service'),
        rating: this.rating(),
        body: get('body'),
        visitedOn: month ? `${month}-01` : null,
        media: this.media(),
      });
      this.msg.set({ shop, ok: r.ok, text: r.message });
      if (r.ok) {
        this.uploaded.clear();
        if (this.removedSaved.length) void this.pass.removePhotos(this.removedSaved);
        this.removedSaved = [];
        this.openForm.set(null);
      }
    } finally {
      this.busy.set(false);
    }
  }

  protected async onDelete(shop: string) {
    if (!confirm('¿Borrar tu reseña de este taller? No se puede deshacer.')) return;
    this.busy.set(true);
    try {
      const r = await this.pass.deleteReview(shop);
      this.msg.set({ shop, ok: r.ok, text: r.message });
      if (r.ok) {
        void this.discardUploads();
        this.openForm.set(null);
      }
    } finally {
      this.busy.set(false);
    }
  }

  // ------------------------------------------------------------ Propietarios
  protected async claim(e: Event, shop: string) {
    e.preventDefault();
    const message = String(new FormData(e.target as HTMLFormElement).get('message') ?? '');
    const r = await this.pass.call('claim_workshop', { p_workshop: shop, p_message: message });
    this.msg.set({ shop, ok: r.ok, text: r.ok ? 'Solicitud enviada. Un administrador te contactará para comprobarlo.' : r.error });
    if (r.ok) {
      this.claimOpen.set(null);
      await this.pass.refreshWorkshops();
    }
  }

  /** Fotos subidas en esta edición de la ficha (se borran si se cancela o se quitan). */
  private shopUploads = new Set<string>();

  private discardShopUploads() {
    if (this.shopUploads.size) void this.pass.removePhotos([...this.shopUploads]);
    this.shopUploads.clear();
  }

  protected cancelEdit() {
    this.discardShopUploads();
    this.editing.set(null);
  }

  protected startEdit(w: Workshop) {
    this.discardShopUploads();
    this.editing.set(w);
    this.editPhotos.set([...w.photos]);
    this.editQueue.set([]);
    this.msg.set(null);
  }

  protected onShopFiles(e: Event) {
    const input = e.target as HTMLInputElement;
    const room = 8 - this.editPhotos().length - this.editQueue().length;
    this.editQueue.update((q) => [...q, ...[...(input.files ?? [])].filter((f) => f.type.startsWith('image/')).slice(0, Math.max(0, room))]);
    input.value = '';
  }

  protected async onShopPhoto(p: ProcessedPhoto, shop: string) {
    this.uploading.set('Subiendo foto…');
    try {
      const r = await this.pass.uploadPhoto({ 640: p[640], 1400: p[1400] }, 'workshops');
      if (!r.src) return this.msg.set({ shop, ok: false, text: r.error ?? 'No se ha podido subir la foto.' });
      this.shopUploads.add(r.src);
      this.editPhotos.update((list) => [...list, { src: r.src!, w: p.w, h: p.h, color: p.color }]);
      this.editQueue.update((q) => q.slice(1));
    } finally {
      this.uploading.set(null);
    }
  }

  protected removeShopPhoto(i: number) {
    this.editPhotos.update((list) => list.filter((_, j) => j !== i));
  }

  protected async saveShop(e: Event, w: Workshop) {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const get = (k: string) => String(f.get(k) ?? '').trim();
    if (!onlyHttpsLinks(get('booking'))) return this.msg.set({ shop: w.id, ok: false, text: 'Los enlaces para pedir cita tienen que empezar por https://.' });
    const r = await this.pass.call('owner_update_workshop', {
      p_workshop: w.id,
      p: {
        area: get('area'), address: get('address'), maps_query: get('maps_query'), phone: get('phone'),
        whatsapp: get('whatsapp').replace(/\D/g, ''), instagram: get('instagram').replace('@', ''), booking: get('booking'),
        hours: get('hours'), services: get('services'), about: get('about'), offer: get('offer'), photos: this.editPhotos(),
      },
    });
    this.msg.set({ shop: w.id, ok: r.ok, text: r.ok ? 'Ficha actualizada.' : r.error });
    if (r.ok) {
      // Las que se han quitado (guardadas o recién subidas) ya no las usa nadie
      const kept = new Set(this.editPhotos().map((p) => p.src));
      const gone = [...new Set([...w.photos.map((p) => p.src), ...this.shopUploads])].filter((s) => s.startsWith('w/') && !kept.has(s));
      this.shopUploads.clear();
      if (gone.length) void this.pass.removePhotos(gone);
      this.editing.set(null);
      await this.pass.refreshWorkshops();
    }
  }

  protected shopPhoto(p: CarPhoto, size: 640 | 1400) {
    return this.pass.photoUrl(p.src, size);
  }

  protected async reply(e: Event, r: Review) {
    e.preventDefault();
    const text = String(new FormData(e.target as HTMLFormElement).get('reply') ?? '').trim();
    const res = await this.pass.call('owner_reply', { p_review: r.id, p_text: text || null });
    this.msg.set({ shop: r.workshopId, ok: res.ok, text: res.ok ? (text ? 'Respuesta publicada.' : 'Respuesta borrada.') : res.error });
    if (res.ok) {
      this.replyOpen.set(null);
      await this.pass.refreshReviews();
    }
  }

  protected async vote(r: Review) {
    if (!this.pass.userId()) return this.msg.set({ shop: r.workshopId, ok: false, text: 'Entra con tu cuenta para votar.' });
    const res = await this.pass.call('vote_review', { p_review: r.id });
    if (!res.ok) this.msg.set({ shop: r.workshopId, ok: false, text: res.error });
    await this.pass.refreshReviews();
  }

  protected async hide(r: Review) {
    const res = await this.pass.call('admin_hide_review', { p_review: r.id, p_hidden: !r.isHidden });
    this.msg.set({ shop: r.workshopId, ok: res.ok, text: res.ok ? (r.isHidden ? 'Reseña visible otra vez.' : 'Reseña ocultada.') : res.error });
    await this.pass.refreshReviews();
  }
}

/** Ficha de serie (talleres.config.ts) con la forma de la base de datos. */
function fromStatic(w: StaticWorkshop): Workshop {
  return {
    id: w.id, name: w.name, area: w.area, address: w.address ?? null, maps_query: w.mapsQuery, phone: w.phone ?? null,
    whatsapp: w.whatsapp ?? null, instagram: w.instagram ?? null, booking: w.booking, hours: null, services: null, about: null,
    offer: null, photos: [], verified: false, is_mine: false, active: true, claim_pending: false,
  };
}
