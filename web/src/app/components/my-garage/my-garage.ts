import { ChangeDetectionStrategy, Component, ElementRef, ViewEncapsulation, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { type Catalog, type CatalogVersion, loadCatalog } from '../../catalog';
import { AccountGarageService } from '../../services/account-garage.service';
import { GarageService } from '../../services/garage.service';
import type { AdminItem, CarInput, CarPhoto, MyCar } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';
import { Icon } from '../icon/icon';
import { PlateTool, type ProcessedPhoto } from '../plate-tool/plate-tool';

type View = 'list' | 'form' | 'review';
interface Msg { ok: boolean; text: string }

const MAX_CARS = 5;
const MAX_PHOTOS = 6;
const EMPTY: CarInput = { type: 'coche', brand: '', model: '', year: null, engine: '', cv: null, mods: '', instagram: null, catalogId: null, claimCarId: null, photos: [] };
const STATUS_LABEL: Record<MyCar['status'], string> = { pendiente: 'Pendiente de revisión', aprobado: 'Publicado', rechazado: 'Rechazado' };

/** Diálogo "Mi garaje": mis coches, añadir/editar/reclamar y (admins) revisión. */
@Component({
  selector: 'app-my-garage',
  imports: [Icon, PlateTool],
  templateUrl: './my-garage.html',
  styleUrl: './my-garage.css',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MyGarage {
  protected readonly pass = inject(PassService);
  protected readonly account = inject(AccountGarageService);
  private readonly garage = inject(GarageService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly maxCars = MAX_CARS;
  protected readonly maxPhotos = MAX_PHOTOS;
  protected readonly statusLabel = STATUS_LABEL;
  protected readonly thisYear = new Date().getFullYear();

  protected readonly view = signal<View>('list');
  protected readonly editing = signal<string | null>(null);
  protected readonly draft = signal<CarInput>({ ...EMPTY });
  protected readonly busy = signal(false);
  protected readonly msg = signal<Msg | null>(null);
  protected readonly confirmed = signal(false);
  /** Fotos pendientes de pasar por la herramienta de matrículas. */
  protected readonly queue = signal<File[]>([]);
  /** Fotos subidas en esta edición (se borran si se cancela). */
  private uploaded = new Set<string>();

  protected readonly catalog = signal<Catalog | null>(null);
  protected readonly catalogError = signal(false);
  protected readonly query = signal('');
  protected readonly results = computed(() => this.catalog()?.search(this.query()) ?? []);
  protected readonly chosen = computed(() => this.catalog()?.get(this.draft().catalogId) ?? null);
  protected readonly brands = computed(() => {
    const set = new Set([...(this.catalog()?.brands ?? []), ...this.garage.staticCars().map((c) => c.brand)]);
    return [...set].sort((a, b) => a.localeCompare(b, 'es'));
  });
  protected readonly claimedCar = computed(() => {
    const id = this.draft().claimCarId;
    return id ? this.garage.staticCars().find((c) => c.id === id) ?? null : null;
  });

  protected readonly notes = signal<Record<string, string>>({});
  /** Anuncio listo para el grupo de WhatsApp (tras aprobar o desde un coche publicado). */
  protected readonly announce = signal<{ text: string; copied: boolean | null } | null>(null);

  constructor() {
    // Abrir/cerrar el <dialog> según el servicio
    effect(() => {
      const open = this.account.open();
      const d = this.dialog().nativeElement;
      untracked(() => {
        if (open && !d.open) {
          d.showModal();
          void this.prepare();
        } else if (!open && d.open) d.close();
      });
    });
  }

  private async prepare() {
    this.msg.set(null);
    const claim = this.account.claim();
    const car = this.pass.myCars().find(c => c.id === this.account.editId());
    if (car) this.edit(car);
    else if (claim) this.startClaim(claim);
    else if (this.account.newRequested() && this.pass.myCars().length < MAX_CARS) this.newCar();
    else this.view.set('list');
    this.account.newRequested.set(false);
    if (!this.catalog()) {
      try {
        this.catalog.set(await loadCatalog());
      } catch {
        this.catalogError.set(true);
      }
    }
  }

  protected close() {
    this.account.open.set(false);
  }

  protected onClosed() {
    void this.discardUploads();
    this.account.open.set(false);
    this.account.claim.set(null);
    this.account.editId.set(null);
    this.view.set('list');
  }

  protected goToLogin() {
    this.close();
    location.hash = '#pase';
  }

  // ------------------------------------------------------------ Formulario

  protected newCar() {
    this.editing.set(null);
    this.draft.set({ ...EMPTY, photos: [] });
    this.openForm();
  }

  protected edit(c: MyCar) {
    this.editing.set(c.id);
    const { id: _i, status: _s, adminNote: _a, isPublished: _p, isHidden: _h, updatedAt: _u, ...input } = c;
    this.draft.set({ ...input, photos: [...input.photos] });
    this.openForm();
  }

  private startClaim(carId: string) {
    const c = this.garage.staticCars().find((x) => x.id === carId);
    if (!c) {
      this.view.set('list');
      return;
    }
    this.editing.set(null);
    this.draft.set({
      type: c.type, brand: c.brand, model: c.model, year: c.year, engine: c.engine, cv: c.cv,
      mods: c.mods.join('\n'), instagram: c.instagram[0] ?? null, catalogId: null, claimCarId: c.id,
      photos: c.photos.map(({ src, w, h, color }) => ({ src, w, h, color })),
    });
    this.openForm();
  }

  private openForm() {
    this.query.set('');
    this.confirmed.set(false);
    this.msg.set(null);
    this.queue.set([]);
    this.view.set('form');
  }

  protected patch(p: Partial<CarInput>) {
    this.draft.update((d) => ({ ...d, ...p }));
  }

  protected text(e: Event) {
    return (e.target as HTMLInputElement).value;
  }

  protected num(e: Event) {
    const v = (e.target as HTMLInputElement).value.trim();
    return v ? Number(v) : null;
  }

  protected pick(v: CatalogVersion) {
    this.patch({ catalogId: v.id, type: v.type, brand: v.brand, model: v.model, engine: v.engine, cv: v.cv });
    this.query.set('');
  }

  protected photoSrc(p: CarPhoto) {
    return this.pass.photoUrl(p.src, 640);
  }

  protected onFiles(e: Event) {
    const input = e.target as HTMLInputElement;
    const room = MAX_PHOTOS - this.draft().photos.length - this.queue().length;
    const files = [...(input.files ?? [])].filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
    this.queue.update((q) => [...q, ...files.slice(0, Math.max(0, room))]);
    if (files.length > room) this.msg.set({ ok: false, text: `Como máximo ${MAX_PHOTOS} fotos por coche.` });
    input.value = '';
  }

  protected async onProcessed(p: ProcessedPhoto) {
    this.busy.set(true);
    try {
      const r = await this.pass.uploadPhoto({ 640: p[640], 1400: p[1400] });
      if (r.error || !r.src) {
        this.msg.set({ ok: false, text: r.error ?? 'No se ha podido subir la foto.' });
        return;
      }
      this.uploaded.add(r.src);
      this.patch({ photos: [...this.draft().photos, { src: r.src, w: p.w, h: p.h, color: p.color }] });
      this.queue.update((q) => q.slice(1));
    } finally {
      this.busy.set(false);
    }
  }

  protected skipPhoto() {
    this.queue.update((q) => q.slice(1));
  }

  protected removePhoto(i: number) {
    const ph = this.draft().photos[i];
    this.patch({ photos: this.draft().photos.filter((_, j) => j !== i) });
    // Las fotos recién subidas se borran ya; las de una versión aprobada, al aprobar la nueva no hacen falta.
    if (this.uploaded.delete(ph.src)) void this.pass.removePhotos([ph.src]);
  }

  protected movePhoto(i: number, dir: -1 | 1) {
    const list = [...this.draft().photos];
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.patch({ photos: list });
  }

  protected async save(e: Event) {
    e.preventDefault();
    if (this.queue().length) {
      this.msg.set({ ok: false, text: 'Termina de tapar la matrícula de las fotos pendientes (o descártalas).' });
      return;
    }
    if (!this.confirmed()) {
      this.msg.set({ ok: false, text: 'Confirma que es tu vehículo y que no se ve ninguna matrícula.' });
      return;
    }
    this.busy.set(true);
    try {
      const r = await this.pass.saveCar(this.editing(), this.draft());
      this.msg.set({ ok: r.ok, text: r.message });
      if (r.ok) {
        this.uploaded.clear();
        this.account.claim.set(null);
        this.view.set('list');
      }
    } finally {
      this.busy.set(false);
    }
  }

  protected async cancelForm() {
    await this.discardUploads();
    this.account.claim.set(null);
    this.msg.set(null);
    this.view.set('list');
  }

  private async discardUploads() {
    if (this.uploaded.size) await this.pass.removePhotos([...this.uploaded]);
    this.uploaded.clear();
  }

  protected async remove(c: MyCar) {
    if (!confirm(`¿Borrar tu ${c.brand} ${c.model}? Si está publicado, desaparece de El Garaje. No se puede deshacer.`)) return;
    this.busy.set(true);
    try {
      this.msg.set(await this.pass.deleteCar(c.id).then((r) => ({ ok: r.ok, text: r.message })));
    } finally {
      this.busy.set(false);
    }
  }

  // ------------------------------------------------------------ Revisión (admins)

  protected async openReview() {
    this.msg.set(null);
    this.view.set('review');
    await this.pass.refreshGarage();
  }

  protected claimName(id: string | null) {
    const c = id ? this.garage.staticCars().find((x) => x.id === id) : null;
    return c ? `${c.brand} ${c.model} de ${c.owner}${c.alias ? ` (${c.alias})` : ''}` : id;
  }

  protected versionName(id: string | null) {
    return this.catalog()?.get(id)?.version ?? null;
  }

  protected setNote(id: string, e: Event) {
    this.notes.update((n) => ({ ...n, [id]: (e.target as HTMLTextAreaElement).value }));
  }

  protected async decide(item: AdminItem, approve: boolean) {
    this.busy.set(true);
    try {
      const r = await this.pass.adminDecide(item.id, approve, approve ? null : this.notes()[item.id] ?? '', item.updatedAt);
      this.msg.set({ ok: r.ok, text: r.message });
      if (r.ok && approve) this.announce.set({ text: this.account.announcement(item, item.alias, !!item.published), copied: null });
    } finally {
      this.busy.set(false);
    }
  }

  /** Anunciar uno de mis coches publicados. */
  protected announceMine(c: MyCar) {
    this.announce.set({ text: this.account.announcement(c, this.pass.profile()?.alias ?? '', false), copied: null });
  }

  protected async toGroup() {
    const a = this.announce();
    if (a) this.announce.set({ ...a, copied: await this.account.shareToGroup(a.text) });
  }

  protected modsList(m: string) {
    return m.split('\n').map((x) => x.trim()).filter(Boolean);
  }
}
