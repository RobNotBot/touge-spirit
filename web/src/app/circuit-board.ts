import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  afterNextRender,
  inject,
  input,
  output,
  ChangeDetectionStrategy,
  signal,
  viewChild,
} from '@angular/core';
import { Circuit, Piece } from './circuit';

@Component({
  selector: 'app-circuit',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './circuit-board.html',
  styleUrl: './circuit-board.css',
  host: { '[class.immersive]': 'immersive()' },
})
export class CircuitBoard {
  private readonly destroyRef = inject(DestroyRef);
  private readonly effectsHost = viewChild<ElementRef<HTMLDivElement>>('effectsHost');
  private readonly boardRoot = viewChild<ElementRef<HTMLElement>>('boardRoot');
  private pixiApp?: import('pixi.js').Application;
  private removePixiTicker?: () => void;
  private originalBodyOverflow = '';
  readonly match = input.required<Circuit>();
  readonly finish = output<void>();
  readonly leave = output<void>();
  readonly confirming = signal(false);
  readonly immersive = signal(false);

  constructor() {
    afterNextRender(() => void this.initPixi());
    this.destroyRef.onDestroy(() => {
      this.removePixiTicker?.();
      this.pixiApp?.destroy({ removeView: true }, { children: true });
      if (this.immersive()) document.body.style.overflow = this.originalBodyOverflow;
    });
  }

  advance() {
    const m = this.match();
    m.advance();
    void this.animate('.control', { y: 8, autoAlpha: 0.6 }, { y: 0, autoAlpha: 1, duration: 0.35, ease: 'power2.out' });
    this.spawnImpact();
    if (m.phase === 'over') this.finish.emit();
  }

  use(card: Piece) {
    // Kept as a narrow UI wrapper so the existing Circuit rules remain authoritative.
    const m = this.match();
    const fieldSize = m.me.field.length;
    m.use(card);
    if (m.me.field.length > fieldSize) {
      void this.animate('.field:not(.foe) .unit:last-child', { x: -90, y: 18, autoAlpha: 0, scale: 0.86 }, { x: 0, y: 0, autoAlpha: 1, scale: 1, duration: 0.55, ease: 'back.out(1.7)' });
      this.spawnImpact();
    } else {
      void this.animate('.hand .chosen', { y: 8, scale: 0.96 }, { y: 0, scale: 1, duration: 0.24, ease: 'power2.out' });
    }
  }

  pick(piece: Parameters<Circuit['pick']>[0]) {
    this.match().pick(piece);
    void this.animate('.field .unit.attacking, .field .unit.chosen, .field .unit.defender', { y: 7 }, { y: 0, duration: 0.24, ease: 'back.out(2)' });
    if (this.match().attackers.length) this.spawnImpact();
  }

  convert(card: Piece) {
    this.match().convert(card);
    void this.animate('.readout', { scale: 0.97, filter: 'brightness(1.5)' }, { scale: 1, filter: 'brightness(1)', duration: 0.35, ease: 'power2.out' });
  }

  toggleImmersive() {
    const next = !this.immersive();
    if (next) {
      this.originalBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    } else document.body.style.overflow = this.originalBodyOverflow;
    this.immersive.set(next);
  }

  @HostListener('document:keydown.escape')
  onEscape() { if (this.immersive()) this.toggleImmersive(); }

  private async initPixi() {
    const host = this.effectsHost()?.nativeElement;
    if (!host || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    try {
      const { Application, Graphics } = await import('pixi.js');
      if (!host.isConnected) return;
      const app = new Application();
      await app.init({ resizeTo: host, backgroundAlpha: 0, antialias: true, autoDensity: true, resolution: Math.min(window.devicePixelRatio || 1, 2), preference: 'webgl' });
      if (!host.isConnected) { app.destroy({ removeView: true }); return; }
      this.pixiApp = app;
      app.canvas.className = 'tabletop__pixi-canvas';
      app.canvas.setAttribute('aria-hidden', 'true');
      host.appendChild(app.canvas);
      const rain = Array.from({ length: 72 }, () => ({ x: Math.random() * host.clientWidth, y: Math.random() * host.clientHeight, speed: 3 + Math.random() * 7, length: 6 + Math.random() * 15 }));
      const mist = Array.from({ length: 6 }, (_, index) => ({ x: host.clientWidth * index / 5, y: host.clientHeight * (.35 + Math.random() * .28), phase: Math.random() * Math.PI * 2, radius: 45 + Math.random() * 90 }));
      const sparks: Array<{ node: InstanceType<typeof Graphics>; x: number; y: number; vx: number; vy: number; age: number; life: number }> = [];
      const layer = new Graphics();
      app.stage.addChild(layer);
      const tick = (ticker: { deltaTime: number }) => {
        const w = host.clientWidth; const h = host.clientHeight; const delta = ticker.deltaTime;
        layer.clear();
        for (const drop of rain) {
          drop.x += .65 * delta; drop.y += drop.speed * delta;
          if (drop.y > h + 18) { drop.y = -drop.length; drop.x = Math.random() * w; }
          layer.moveTo(drop.x, drop.y).lineTo(drop.x - 2, drop.y + drop.length).stroke({ color: 0xd4e9e9, alpha: .2, width: 1 });
        }
        for (const puff of mist) {
          puff.phase += .002 * delta;
          const x = (puff.x + Math.sin(puff.phase) * 48 + w) % (w + 1);
          layer.ellipse(x, puff.y, puff.radius, 13 + puff.radius * .08).fill({ color: 0xb9d3d0, alpha: .035 });
        }
        for (let i = sparks.length - 1; i >= 0; i--) {
          const spark = sparks[i]; spark.age += delta; spark.x += spark.vx * delta; spark.y += spark.vy * delta; spark.vy += .1 * delta;
          spark.node.position.set(spark.x, spark.y); spark.node.alpha = Math.max(0, 1 - spark.age / spark.life);
          if (spark.age >= spark.life) { app.stage.removeChild(spark.node); spark.node.destroy(); sparks.splice(i, 1); }
        }
      };
      app.ticker.add(tick);
      this.removePixiTicker = () => app.ticker.remove(tick);
      this.spawnSparks = (x, y) => {
        for (let i = 0; i < 16; i++) {
          const node = new Graphics().circle(0, 0, 1.5 + Math.random() * 2.5).fill({ color: i % 3 ? 0x9fe0d6 : 0xff9a68 });
          app.stage.addChild(node);
          sparks.push({ node, x, y, vx: (Math.random() - .5) * 5, vy: -1 - Math.random() * 4, age: 0, life: 22 + Math.random() * 16 });
        }
      };
    } catch (error) {
      console.warn('Los efectos PixiJS no se pudieron iniciar.', error);
    }
  }

  private spawnSparks?: (x: number, y: number) => void;
  private spawnImpact() {
    const host = this.effectsHost()?.nativeElement;
    if (host) this.spawnSparks?.(host.clientWidth * (.35 + Math.random() * .3), host.clientHeight * (.38 + Math.random() * .34));
  }

  private async animate(selector: string, from: object, to: object) {
    if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const gsap = (await import('gsap')).gsap;
    const target = this.boardRoot()?.nativeElement.querySelectorAll(selector);
    if (target?.length) gsap.fromTo(target, from, to);
  }
}
