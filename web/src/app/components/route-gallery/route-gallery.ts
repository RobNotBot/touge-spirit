import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { Icon } from '../icon/icon';
import { PassService } from '../../services/pass.service';
import { ScrollService } from '../../services/scroll.service';
import { UiService } from '../../services/ui.service';
import { ALBUM_BUCKET, AlbumPhoto, AlbumRoute, albumHash, albumShare, albumThumb, albumUrl, fileSafe, groupAlbumPhotos, photoName, prepareAlbumPhoto } from './route-gallery-utils';
import { makePhotoZip, saveLocalFile } from './photo-zip';

const PHOTO_COLUMNS = 'id,route_id,author_alias,storage_path,width,height,created_at';
const ROUTE_COLUMNS = 'id,title,date,checkin_closes';
const MAX_BATCH = 20;
const MAX_DOWNLOAD = 30;

@Component({
  selector: 'app-route-gallery',
  imports: [Icon],
  templateUrl: './route-gallery.html',
  styleUrl: './route-gallery.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RouteGallery {
  protected readonly pass = inject(PassService);
  protected readonly scroll = inject(ScrollService);
  private readonly ui = inject(UiService);
  private readonly host = inject(ElementRef<HTMLElement>);
  protected readonly route = signal<AlbumRoute | null>(null);
  protected readonly routes = signal<AlbumRoute[]>([]);
  protected readonly photos = signal<AlbumPhoto[]>([]);
  protected readonly groups = computed(() => groupAlbumPhotos(this.photos()));
  protected readonly selected = signal<Set<string>>(new Set());
  protected readonly pending = signal<File[]>([]);
  protected readonly consent = signal(false);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly progress = signal('');
  protected readonly uploadBusy = signal(false);
  protected readonly downloadBusy = signal(false);
  protected readonly deleting = signal<string | null>(null);
  protected readonly reload = signal(0);
  protected readonly albumHash = albumHash;
  protected readonly albumShare = albumShare;
  protected readonly maxDownload = MAX_DOWNLOAD;
  protected readonly dateFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });

  constructor() {
    afterNextRender(() => {
      const observer = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) {
          observer.disconnect();
          void this.pass.start();
        }
      }, { rootMargin: '800px 0px' });
      observer.observe(this.host.nativeElement);
    });
    effect(cleanup => {
      const id = this.scroll.galleryId(), ready = this.pass.status();
      this.reload();
      if (ready !== 'ready') {
        if (ready === 'error' || ready === 'closed') this.error.set('No se ha podido conectar con las rutas.');
        return;
      }
      const client = this.pass.radioClient();
      if (!client) { this.error.set('La galería no está disponible en este modo.'); this.loading.set(false); return; }
      this.loading.set(true); this.error.set('');
      let cancelled = false;
      cleanup(() => { cancelled = true; });
      untracked(() => {
        if (!id) {
          this.route.set(null); this.selected.set(new Set()); this.photos.set([]);
          void Promise.resolve(client.from('routes').select(ROUTE_COLUMNS).eq('kind','ruta')
            .lt('checkin_closes', new Date().toISOString()).order('date', { ascending: false }).limit(50))
            .then(({ data, error }) => {
              if (cancelled) return;
              if (error) throw error;
              this.routes.set((data ?? []) as AlbumRoute[]); this.loading.set(false);
            }).catch(() => { if (!cancelled) { this.loading.set(false); this.error.set('No se han podido cargar las rutas.'); } });
          return;
        }
        // En una navegación distinta no se conservan selecciones ni archivos de otra ruta.
        if (this.route()?.id !== id) { this.route.set(null); this.photos.set([]); this.selected.set(new Set()); this.pending.set([]); this.consent.set(false); }
        void (async () => {
          try {
            const response = await client.from('routes').select(ROUTE_COLUMNS).eq('id',id).eq('kind','ruta')
              .lt('checkin_closes', new Date().toISOString()).maybeSingle();
            if (cancelled) return;
            if (response.error) throw response.error;
            if (!response.data) { this.error.set('Esta ruta todavía no está disponible o no existe.'); return; }
            this.route.set(response.data as AlbumRoute);
            // Paginar para no truncar las galerías grandes en el límite del API.
            const items: AlbumPhoto[] = [];
            for (let start=0;;start+=500) {
              const result = await client.from('route_album_photos').select(PHOTO_COLUMNS).eq('route_id',id)
                .order('created_at',{ascending:false}).order('id',{ascending:false}).range(start,start+499);
              if (cancelled) return;
              if (result.error) throw result.error;
              const batch = (result.data ?? []) as AlbumPhoto[];
              items.push(...batch);
              if (batch.length < 500) break;
            }
            this.photos.set(items);
            const keep = new Set(items.map(p => p.id));
            this.selected.update(ids => new Set([...ids].filter(i => keep.has(i))));
          } catch { if (!cancelled) this.error.set('No se han podido cargar las fotos. Vuelve a intentarlo.'); }
          finally { if (!cancelled) this.loading.set(false); }
        })();
      });
    });
  }

  protected refresh() { this.reload.update(n => n + 1); }
  protected longDate(date: string) { return this.dateFmt.format(new Date(date + 'T12:00:00')); }
  protected photoUrl(photo: AlbumPhoto, thumb = false): string {
    return this.pass.radioClient()?.storage.from(ALBUM_BUCKET).getPublicUrl(thumb ? albumThumb(photo.storage_path) : photo.storage_path).data.publicUrl ?? '';
  }
  protected async copy(route: AlbumRoute) {
    try { await navigator.clipboard.writeText(albumUrl(route.id)); this.ui.toast('Enlace del álbum copiado.'); }
    catch { this.ui.toast('No se pudo copiar. Usa Compartir por WhatsApp.'); }
  }
  protected pick(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []).filter(f => f.type.startsWith('image/') || /\.(heic|heif|jpg|jpeg|png|webp)$/i.test(f.name));
    input.value = '';
    if (!files.length) return;
    if (files.length > MAX_BATCH) this.ui.toast('Puedes subir hasta ' + MAX_BATCH + ' fotos cada vez.');
    this.pending.set(files.slice(0, MAX_BATCH));
    this.consent.set(false);
  }
  protected async upload() {
    const id = this.route()?.id, author = this.pass.userId(), client = this.pass.radioClient();
    const files = this.pending();
    if (!id || !author || !client || !this.consent() || !files.length || this.uploadBusy()) return;
    this.uploadBusy.set(true); this.progress.set('Preparando fotos…');
    let success = 0; const failed: File[] = [];
    for (const file of files) {
      this.progress.set('Subiendo foto ' + (success + failed.length + 1) + ' de ' + files.length + '…');
      const photoId = crypto.randomUUID(), path = id + '/' + author + '/' + photoId + '.jpg';
      const thumb = albumThumb(path);
      let uploaded = false;
      try {
        if (file.size > 25 * 1024 * 1024) throw new Error('Archivo demasiado grande.');
        const image = await prepareAlbumPhoto(file);
        const first = await client.storage.from(ALBUM_BUCKET).upload(path, image.full, { contentType:'image/jpeg', cacheControl:'300', upsert:false });
        if (first.error) throw first.error;
        uploaded = true;
        const second = await client.storage.from(ALBUM_BUCKET).upload(thumb, image.thumb, { contentType:'image/jpeg', cacheControl:'300', upsert:false });
        if (second.error) throw second.error;
        const inserted = await client.from('route_album_photos').insert({ id:photoId, route_id:id, width:image.width, height:image.height, public_consent:true });
        if (inserted.error) throw inserted.error;
        success++;
      } catch {
        if (uploaded) await client.storage.from(ALBUM_BUCKET).remove([path, thumb]).catch(() => null);
        failed.push(file);
      }
    }
    this.uploadBusy.set(false); this.progress.set('');
    if (this.route()?.id === id) { this.pending.set(failed); this.consent.set(false); this.reload.update(n => n+1); }
    this.ui.toast(success + ' foto' + (success === 1 ? '' : 's') + ' publicada' + (success === 1 ? '' : 's') + (failed.length ? '. ' + failed.length + ' no se pudieron subir; puedes reintentarlo.' : '.'));
  }
  protected toggle(photo: AlbumPhoto) {
    this.selected.update(ids => {
      const next = new Set(ids);
      if (next.has(photo.id)) next.delete(photo.id);
      else if (next.size < MAX_DOWNLOAD) next.add(photo.id);
      else this.ui.toast('Selecciona hasta ' + MAX_DOWNLOAD + ' fotos por descarga.');
      return next;
    });
  }
  protected selectGroup(ids: AlbumPhoto[]) {
    this.selected.update(current => {
      const next = new Set(current);
      if (ids.every(photo => next.has(photo.id))) ids.forEach(photo => next.delete(photo.id));
      else { for (const photo of ids) { if (next.size >= MAX_DOWNLOAD) break; next.add(photo.id); } }
      if (next.size === MAX_DOWNLOAD) this.ui.toast('Máximo ' + MAX_DOWNLOAD + ' fotos por descarga.');
      return next;
    });
  }
  protected clearSelection() { this.selected.set(new Set()); }
  protected canDelete(photo: AlbumPhoto) {
    return !!this.pass.userId() && (this.pass.isAdmin() || photo.storage_path.split('/')[1] === this.pass.userId());
  }
  protected async remove(photo: AlbumPhoto) {
    const client = this.pass.radioClient();
    if (!client || !this.canDelete(photo) || this.deleting() || !confirm('¿Retirar esta foto de la galería pública?')) return;
    this.deleting.set(photo.id);
    try {
      const result = await client.from('route_album_photos').delete().eq('id',photo.id).select('id');
      if (result.error || !result.data?.length) throw new Error('No se ha podido retirar.');
      this.photos.update(items => items.filter(p => p.id !== photo.id));
      this.selected.update(ids => { const next = new Set(ids); next.delete(photo.id); return next; });
      const removed = await client.storage.from(ALBUM_BUCKET).remove([photo.storage_path, albumThumb(photo.storage_path)]);
      this.ui.toast(removed.error ? 'Retirada del álbum. Avisa al administrador para eliminar los archivos.' : 'Foto retirada.');
    } catch { this.ui.toast('No se ha podido retirar la foto.'); }
    finally { this.deleting.set(null); }
  }
  protected async download() {
    const route = this.route();
    const photos = this.photos().filter(p => this.selected().has(p.id));
    if (!route || !photos.length || this.downloadBusy()) return;
    this.downloadBusy.set(true);
    try {
      const files: { name: string; blob: Blob }[] = [];
      for (const photo of photos) {
        this.progress.set('Descargando ' + (files.length + 1) + ' de ' + photos.length + '…');
        const result = await fetch(this.photoUrl(photo));
        if (!result.ok) throw new Error('No se pudo obtener una foto.');
        files.push({ name: photoName(photo), blob: await result.blob() });
      }
      if (files.length === 1) saveLocalFile(files[0].blob, files[0].name);
      else {
        this.progress.set('Preparando el archivo ZIP…');
        saveLocalFile(await makePhotoZip(files), fileSafe(route.title) + '-fotos.zip');
      }
      this.ui.toast('Descarga preparada. Revisa las descargas de tu dispositivo.');
    } catch { this.ui.toast('No se pudieron descargar todas las fotos. Inténtalo de nuevo.'); }
    finally { this.downloadBusy.set(false); this.progress.set(''); }
  }
}
