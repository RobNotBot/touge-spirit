import { ChangeDetectionStrategy, Component, ElementRef, ViewEncapsulation, effect, input, output, signal, viewChild } from '@angular/core';

/** Recuadro en coordenadas relativas (0–1) a la foto. */
interface Box { x: number; y: number; w: number; h: number }

export interface ProcessedPhoto {
  640: Blob;
  1400: Blob;
  w: number;
  h: number;
  color: string;
}

const MAX_W = 1400;
const SMALL_W = 640;

/**
 * Tapa las matrículas EN EL PROPIO DISPOSITIVO antes de subir una foto:
 * el usuario dibuja un recuadro sobre cada matrícula y esa zona se
 * difumina por completo. La foto original nunca sale del móvil: solo se
 * suben las versiones ya tapadas (1400 y 640 px de ancho).
 */
@Component({
  selector: 'app-plate-tool',
  templateUrl: './plate-tool.html',
  styleUrl: './plate-tool.css',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlateTool {
  readonly file = input.required<File>();
  readonly done = output<ProcessedPhoto>();
  readonly cancel = output<void>();

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  protected readonly boxes = signal<Box[]>([]);
  protected readonly draft = signal<Box | null>(null);
  protected readonly noPlate = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly ready = signal(false);
  protected readonly busy = signal(false);

  private source: ImageBitmap | HTMLImageElement | null = null;
  private start: { x: number; y: number } | null = null;

  constructor() {
    effect(() => void this.load(this.file()));
  }

  private async load(file: File) {
    this.ready.set(false);
    this.boxes.set([]);
    this.noPlate.set(false);
    this.error.set(null);
    try {
      this.source = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => this.viaImage(file));
      const c = this.canvas().nativeElement;
      const scale = Math.min(1, MAX_W / this.source.width);
      c.width = Math.round(this.source.width * scale);
      c.height = Math.round(this.source.height * scale);
      this.render();
      this.ready.set(true);
    } catch {
      this.error.set('No se puede abrir esta foto. Prueba con una JPG o PNG (las HEIC de iPhone, compártelas como JPG).');
    }
  }

  private viaImage(file: File) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('imagen')); };
      img.src = url;
    });
  }

  /** Dibuja la foto y tapa cada recuadro. */
  private render() {
    if (!this.source) return;
    const c = this.canvas().nativeElement;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(this.source, 0, 0, c.width, c.height);
    for (const b of this.boxes()) this.hide(ctx, c, b);
  }

  /**
   * Reduce la zona a 6×2 píxeles y la vuelve a estirar: no queda ningún
   * carácter legible (no es un desenfoque reversible).
   */
  private hide(ctx: CanvasRenderingContext2D, c: HTMLCanvasElement, b: Box) {
    const pad = 0.15;
    const x = Math.max(0, (b.x - b.w * pad) * c.width);
    const y = Math.max(0, (b.y - b.h * pad) * c.height);
    const w = Math.min(c.width - x, b.w * (1 + 2 * pad) * c.width);
    const h = Math.min(c.height - y, b.h * (1 + 2 * pad) * c.height);
    if (w < 2 || h < 2) return;
    const t = document.createElement('canvas');
    t.width = 6;
    t.height = 2;
    t.getContext('2d')!.drawImage(c, x, y, w, h, 0, 0, 6, 2);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(t, 0, 0, 6, 2, x, y, w, h);
    ctx.restore();
  }

  private point(e: PointerEvent) {
    const r = this.canvas().nativeElement.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  }

  protected onDown(e: PointerEvent) {
    if (!this.ready()) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.start = this.point(e);
    this.draft.set({ ...this.start, w: 0, h: 0 });
  }

  protected onMove(e: PointerEvent) {
    if (!this.start) return;
    const p = this.point(e);
    this.draft.set({ x: Math.min(p.x, this.start.x), y: Math.min(p.y, this.start.y), w: Math.abs(p.x - this.start.x), h: Math.abs(p.y - this.start.y) });
  }

  protected onUp() {
    const d = this.draft();
    this.start = null;
    this.draft.set(null);
    if (d && d.w > 0.015 && d.h > 0.01) {
      this.boxes.update((b) => [...b, d]);
      this.noPlate.set(false);
      this.render();
    }
  }

  protected undo() {
    this.boxes.update((b) => b.slice(0, -1));
    this.render();
  }

  protected pct(n: number) {
    return `${(n * 100).toFixed(2)}%`;
  }

  protected async confirm() {
    const c = this.canvas().nativeElement;
    this.busy.set(true);
    try {
      const big = await this.encode(c);
      const small = document.createElement('canvas');
      const s = Math.min(1, SMALL_W / c.width);
      small.width = Math.round(c.width * s);
      small.height = Math.round(c.height * s);
      small.getContext('2d')!.drawImage(c, 0, 0, small.width, small.height);
      const px = document.createElement('canvas');
      px.width = px.height = 1;
      const pctx = px.getContext('2d')!;
      pctx.drawImage(c, 0, 0, 1, 1);
      const [r, g, b] = pctx.getImageData(0, 0, 1, 1).data;
      this.done.emit({ 1400: big, 640: await this.encode(small), w: c.width, h: c.height, color: `rgb(${r},${g},${b})` });
    } catch {
      this.error.set('No se ha podido preparar la foto. Inténtalo otra vez.');
    } finally {
      this.busy.set(false);
    }
  }

  /** WebP si el navegador sabe; si no (Safari), JPEG. */
  private encode(c: HTMLCanvasElement) {
    return new Promise<Blob>((resolve, reject) =>
      c.toBlob((b) => {
        if (b?.type === 'image/webp') resolve(b);
        else c.toBlob((j) => (j ? resolve(j) : reject(new Error('blob'))), 'image/jpeg', 0.85);
      }, 'image/webp', 0.82),
    );
  }
}
