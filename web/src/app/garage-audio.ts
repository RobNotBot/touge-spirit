import { signal } from '@angular/core';
import type { Clip } from './engine-audio';

type Take = { key: string; pcm: Float32Array };
export class GarageAudio {
  private db?: IDBDatabase;
  private disposed = false;
  readonly takes = signal(new Map<string, Float32Array>());
  readonly message = signal('');
  readonly busy = signal(false);
  readonly ready: Promise<void>;
  static readonly rate = 32000;
  constructor(private profile: string) {
    this.ready = new Promise((done) => {
      if (typeof indexedDB === 'undefined') {
        done();
        return;
      }
      const req = indexedDB.open('touge.audio', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('takes', { keyPath: 'key' });
      req.onerror = () => done();
      req.onsuccess = () => {
        if (this.disposed) {
          req.result.close();
          done();
          return;
        }
        this.db = req.result;
        const rows = this.db
          .transaction('takes')
          .objectStore('takes')
          .getAll(IDBKeyRange.bound(profile + '/', profile + '/\uffff'));
        rows.onerror = () => done();
        rows.onsuccess = () => {
          this.takes.set(new Map(rows.result.map((r: Take) => [r.key, r.pcm])));
          done();
        };
      };
    });
  }
  get(id: string, type: Clip) {
    return this.takes().get(this.profile + '/' + id + '/' + type);
  }
  async save(id: string, type: Clip, input?: HTMLInputElement, start = 0) {
    if (this.busy()) return;
    const file = input?.files?.[0];
    if (input && !file) return;
    this.busy.set(true);
    this.message.set('');
    const key = this.profile + '/' + id + '/' + type;
    try {
      let pcm: Float32Array | undefined;
      if (file) {
        if (file.size > 12 * 1024 * 1024) throw Error('Elige un audio de hasta 12 MB.');
        const ctx = new OfflineAudioContext(1, 1, GarageAudio.rate);
        const b = await ctx.decodeAudioData(await file.arrayBuffer());
        if (!Number.isFinite(start) || start < 0 || b.duration - start < 0.25)
          throw Error('Deja al menos 0,25 s después del inicio.');
        const from = Math.round(start * b.sampleRate);
        pcm = b.getChannelData(0).slice(from, from + 2 * b.sampleRate);
        const max = pcm.reduce((p, x) => Math.max(p, Math.abs(x)), 0);
        if (max < 0.002) throw Error('El corte está en silencio. Cambia el inicio.');
        for (let i = 0; i < pcm.length; i++)
          pcm[i] *= (0.78 / max) * Math.min(1, i / 300, (pcm.length - 1 - i) / 2200);
      }
      await this.ready;
      if (!this.db) throw Error('El navegador no permite guardar el audio.');
      const tx = this.db.transaction('takes', 'readwrite');
      const store = tx.objectStore('takes');
      if (pcm) store.put({ key, pcm });
      else store.delete(key);
      await new Promise<void>((ok, fail) => {
        tx.oncomplete = () => ok();
        tx.onabort = () => fail();
      });
      const next = new Map(this.takes());
      if (pcm) next.set(key, pcm);
      else next.delete(key);
      this.takes.set(next);
      this.message.set(
        pcm ? 'Corte guardado en este dispositivo.' : 'Restaurado el sonido de referencia.',
      );
    } catch (e) {
      this.message.set(
        e instanceof Error && !(e instanceof DOMException)
          ? e.message
          : 'No se pudo guardar el audio. Prueba MP3 o WAV.',
      );
    } finally {
      this.busy.set(false);
    }
  }
  close() {
    this.disposed = true;
    this.db?.close();
  }
}
