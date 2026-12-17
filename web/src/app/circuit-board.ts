import { TableAudio } from './table-audio';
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
})
export class CircuitBoard {
  private readonly destroyRef = inject(DestroyRef);
  private readonly effectsHost = viewChild<ElementRef<HTMLDivElement>>('effectsHost');
  private readonly boardRoot = viewChild<ElementRef<HTMLElement>>('boardRoot');
  private pixiApp?: import('pixi.js').Application;
  private removePixiTicker?: () => void;

  readonly match = input.required<Circuit>();
  readonly finish = output<void>();
  readonly leave = output<void>();
  readonly mix = input.required<TableAudio>();
  readonly film = signal<'motor' | 'pops' | ''>('');
  readonly panel = signal('');
  readonly preview = signal<Piece | undefined>(undefined);
  readonly lines = signal<string[]>([]);
  readonly ending = signal('');
  private drag?: { el: HTMLElement; x: number; y: number; ghost?: HTMLElement };
  private dragged = false;
  private observer?: ResizeObserver;
  private timer?: ReturnType<typeof setTimeout>;
  private overflow = '';
  private get root() {
    return this.boardRoot()!.nativeElement as HTMLDialogElement;
  }
  private get reduce() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  constructor() {
    afterNextRender(() => {
      this.overflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      this.root.showModal();
      this.observer = new ResizeObserver(() => this.connect());
      this.observer.observe(this.root);
      this.mix().cue('deal', -0.4);
      this.mix().cue('deal', 0.1, 0.16);
      this.mix().cue('deal', 0.45, 0.32);
      void this.initPixi();
    });
    this.destroyRef.onDestroy(() => {
      clearTimeout(this.timer);
      this.observer?.disconnect();
      this.removePixiTicker?.();
      this.pixiApp?.destroy({ removeView: true }, { children: true });
      document.body.style.overflow = this.overflow;
    });
  }
  @HostListener('document:visibilitychange')
  pause() {
    this.mix().visibility(document.hidden);
  }
  close() {
    if (this.preview()) this.preview.set(undefined);
    else this.panel.set(this.panel() ? '' : 'exit');
  }
  range(key: 'volume' | 'motors', e: Event) {
    this.mix().change(key, Number((e.target as HTMLInputElement).value));
  }
  private unit(c: Piece) {
    const m = this.match();
    return this.root.querySelector<HTMLElement>(
      '[data-id="' + [...m.me.field, ...m.ai.field].indexOf(c) + '"]',
    );
  }
  private connect() {
    const m = this.match(),
      paths: string[] = [];
    for (const a of m.attackers) {
      const b = m.blocks.get(a);
      const start = this.unit(a)?.getBoundingClientRect();
      const end = (
        b
          ? this.unit(b)
          : this.root.querySelector(m.me.field.includes(a) ? '.foe .life' : '.home .life')
      )?.getBoundingClientRect();
      if (start && end) {
        const x = start.left + start.width / 2,
          y = start.top + start.height / 2;
        paths.push(
          'M ' +
            x +
            ' ' +
            y +
            ' Q ' +
            (x + 45) +
            ' ' +
            (y + end.top) / 2 +
            ' ' +
            (end.left + end.width / 2) +
            ' ' +
            (end.top + end.height / 2),
        );
      }
    }
    this.lines.set(paths);
  }
  private impact(target: HTMLElement | null, delay = 0) {
    if (!target || this.reduce) return;
    const rect = target.getBoundingClientRect();
    const x = rect.left + rect.width / 2,
      y = rect.top + rect.height / 2;
    setTimeout(() => {
      if (!this.destroyRef.destroyed) this.spawnSparks?.(x, y);
    }, delay * 1000);
  }
  // La trayectoria usa las posiciones previas al daño, incluso si desaparecen ambas cartas.
  private strike(a: Piece, target: HTMLElement | null, delay: number, blocked: boolean) {
    const from = this.unit(a)?.getBoundingClientRect(),
      to = target?.getBoundingClientRect();
    if (!from || !to || this.reduce) return;
    const dx = to.left + to.width / 2 - from.left - from.width / 2,
      dy = to.top + to.height / 2 - from.top - from.height / 2;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    const color = a.racer?.color || '#b9ecff';
    const tier = a.racer?.tier ?? 0;
    const spawn = (
      x: number,
      y: number,
      style: string,
      frames: Keyframe[],
      wait: number,
      duration: number,
      text = '',
    ) => {
      const el = document.createElement('span');
      el.setAttribute('aria-hidden', 'true');
      el.style.cssText =
        'position:fixed;z-index:7;pointer-events:none;left:' +
        x +
        'px;top:' +
        y +
        'px;color:' +
        color +
        ';' +
        style;
      el.textContent = text;
      this.root.append(el);
      const fx = el.animate(frames, {
        delay: wait * 1000,
        duration,
        fill: 'both',
        easing: 'cubic-bezier(.15,.55,.3,1)',
      });
      fx.onfinish = fx.oncancel = () => el.remove();
    };
    const x = from.left + from.width / 2,
      y = from.top + from.height / 2;
    for (let i = -tier; i <= tier; i++) {
      const len = Math.min(145, Math.hypot(dx, dy) * 0.44);
      const transform = 'rotate(' + angle + 'deg) translateY(' + i * 5 + 'px)';
      spawn(
        x,
        y,
        'height:' +
          (i ? 1 : 4) +
          'px;width:' +
          len +
          'px;transform-origin:0 50%;background:linear-gradient(90deg,transparent,currentColor,white);box-shadow:0 0 8px currentColor;border-radius:20px',
        [
          { opacity: 0, transform: transform + ' scaleX(0)' },
          { opacity: 1, transform: transform + ' scaleX(1)', offset: 0.28 },
          {
            opacity: 1,
            transform: transform + ' translateX(' + (Math.hypot(dx, dy) - len) + 'px)',
            offset: 0.85,
          },
          {
            opacity: 0,
            transform: transform + ' translateX(' + Math.hypot(dx, dy) + 'px) scaleX(.05)',
          },
        ],
        delay,
        290,
      );
    }
    spawn(
      x + dx,
      y + dy,
      'border:3px solid currentColor;border-radius:' +
        (blocked ? '18%' : '50%') +
        ';width:65px;height:65px;box-shadow:inset 0 0 16px currentColor,0 0 18px currentColor;',
      [
        { opacity: 0, transform: 'translate(-50%,-50%) scale(.12)' },
        { opacity: 1, offset: 0.2 },
        { opacity: 0, transform: 'translate(-50%,-50%) scale(' + (1.35 + tier * 0.3) + ')' },
      ],
      delay + 0.22,
      420,
    );
    if (blocked)
      spawn(
        x + dx,
        y + dy,
        'font-weight:900;font-size:12px;padding:4px 8px;background:#061329;border:1px solid currentColor;border-radius:5px;',
        [
          { opacity: 0, transform: 'translate(-50%,0)' },
          { opacity: 1, offset: 0.2 },
          { opacity: 0, transform: 'translate(-50%,-48px)' },
        ],
        delay + 0.24,
        760,
        'BLOQUEO',
      );
  }
  private damage(amount: number, defending: boolean) {
    const rect = this.root
      .querySelector(defending ? '.home .life' : '.foe .life')
      ?.getBoundingClientRect();
    if (!rect || this.reduce || amount <= 0) return;
    const el = document.createElement('b');
    el.style.cssText =
      'position:fixed;z-index:8;pointer-events:none;color:#ffaf7a;font:900 italic 30px var(--font-display);text-shadow:0 2px 6px black;left:' +
      rect.right +
      'px;top:' +
      rect.top +
      'px';
    el.textContent = '−' + amount;
    this.root.append(el);
    const fx = el.animate(
      [
        { opacity: 0, scale: '.5' },
        { opacity: 1, scale: '1.2', offset: 0.27 },
        { opacity: 1, offset: 0.7 },
        { opacity: 0, translate: '12px -24px' },
      ],
      { delay: 250, duration: 910, fill: 'both' },
    );
    fx.onfinish = fx.oncancel = () => el.remove();
  }
  private checkEnd() {
    const m = this.match();
    if (m.phase !== 'over' || this.ending()) return;
    const result = Math.sign(m.me.life - m.ai.life);
    const show = () =>
      this.ending.set(result === 0 ? 'Empate' : result > 0 ? 'Victoria' : 'Derrota');
    if (this.reduce) show();
    else
      setTimeout(() => {
        if (!this.destroyRef.destroyed) show();
      }, 650);
    this.mix().cue(result === 0 ? 'tie' : result > 0 ? 'win' : 'lose', 0, 0.28);
    this.timer = setTimeout(() => this.finish.emit(), 1800);
  }
  advance() {
    const m = this.match(),
      mix = this.mix();
    if (m.phase === 'over') return;
    const before = [...m.ai.field],
      hand = [...m.me.hand],
      resolve = m.response;
    const fighters = [...m.me.field, ...m.ai.field].map((c) => ({ c, node: this.unit(c) }));
    const turn = m.turn,
      life = m.other.life,
      defending = m.defending;
    if (resolve) {
      m.attackers.forEach((a, i) => {
        const delay = i * 0.065;
        const b = m.blocks.get(a),
          target = b
            ? this.unit(b)
            : this.root.querySelector<HTMLElement>(defending ? '.home .life' : '.foe .life');
        this.strike(a, target, delay, !!b);
        this.impact(target, delay + 0.24);
        if (i < 3) mix.cue(b ? 'block' : 'hit', defending ? -0.35 : 0.35, delay + 0.24);
        if (i === 0) mix.engine(a.racer, true, defending ? -0.35 : 0.35);
        if (!this.reduce)
          this.unit(a)?.animate(
            [
              { translate: '0 0' },
              { translate: '0 ' + (defending ? 30 : -30) + 'px' },
              { translate: '0 0' },
            ],
            { duration: 270, delay: delay * 1000 },
          );
      });
    } else mix.cue('turn');
    m.advance();
    if (resolve) {
      this.damage(life - (defending ? m.me : m.ai).life, defending);
      let lost = false;
      for (const { c, node } of fighters) {
        if (!node || m.me.field.includes(c) || m.ai.field.includes(c)) continue;
        lost = true;
        if (!this.reduce) {
          const copy = node.cloneNode(true) as HTMLElement,
            rect = node.getBoundingClientRect();
          copy.removeAttribute('data-id');
          copy.setAttribute('aria-hidden', 'true');
          copy.inert = true;
          copy.style.cssText +=
            ';position:fixed;z-index:5;pointer-events:none;left:' +
            rect.left +
            'px;top:' +
            rect.top +
            'px;width:' +
            rect.width +
            'px;height:' +
            rect.height +
            'px';
          this.root.append(copy);
          const effect = copy.animate(
            [
              { filter: 'brightness(1)' },
              { filter: 'brightness(2)', offset: 0.28 },
              { opacity: 0, translate: '40px 18px', rotate: '18deg', scale: '.55' },
            ],
            { delay: 160, duration: 550 },
          );
          effect.onfinish = () => copy.remove();
        }
      }
      if (lost) mix.cue('wreck', 0, 0.34);
      if (life > (defending ? m.me : m.ai).life && !this.reduce)
        this.root
          .querySelector(defending ? '.home .life' : '.foe .life')
          ?.animate([{ scale: '1' }, { scale: '1.22', color: '#ff6040' }, { scale: '1' }], 500);
    }
    const rival = m.ai.field.find((c) => !before.includes(c));
    if (rival) {
      mix.cue('place', -0.45, 0.11);
      mix.engine(rival.racer, false, -0.45, 0.14);
    }
    if (m.me.hand.some((c) => !hand.includes(c))) mix.cue('slide', 0.4, 0.22);
    if (turn !== m.turn) mix.cue('turn', 0, 0.35);
    this.connect();
    this.checkEnd();
  }
  use(c: Piece) {
    const m = this.match();
    this.preview.set(undefined);
    if (!m.can(c)) return;
    m.use(c);
    if (c.racer) {
      this.mix().cue('place', 0.25);
      this.mix().engine(c.racer, false, 0.25, 0.045);
      requestAnimationFrame(() => {
        if (!this.destroyRef.destroyed) this.impact(this.unit(c));
      });
    } else if (c.action) this.mix().cue(c.action);
    this.checkEnd();
  }
  pick(c: Piece) {
    const m = this.match();
    if (!m.canPick(c)) {
      this.inspect(c);
      return;
    }
    const selected = m.selected;
    m.pick(c);
    this.mix().cue(
      selected ? 'place' : m.phase === 'attack' && m.attackers.includes(c) ? 'attack' : 'block',
    );
    this.impact(this.unit(c));
    this.connect();
  }
  convert(c: Piece) {
    this.preview.set(undefined);
    this.match().convert(c);
    this.mix().cue('fuel');
    void this.animate('.home .fuel', { scale: 0.88 }, { scale: 1, duration: 0.32 });
  }
  inspect(c: Piece) {
    if (this.dragged) {
      this.dragged = false;
      return;
    }
    this.film.set('');
    this.preview.set(c);
    this.mix().cue('slide');
  }
  down(e: PointerEvent) {
    if (!e.isPrimary || e.button !== 0) return;
    this.dragged = false;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    this.drag = { x: e.clientX, y: e.clientY, el };
  }
  move(e: PointerEvent) {
    const d = this.drag;
    if (!d || !e.isPrimary) return;
    if (!d.ghost && d.y - e.clientY > 14) {
      d.ghost = d.el.cloneNode(true) as HTMLElement;
      d.ghost.classList.add('ghost');
      d.ghost.inert = true;
      this.root.append(d.ghost);
      this.mix().cue('slide');
    }
    if (d.ghost) {
      d.ghost.style.left = e.clientX + 'px';
      d.ghost.style.top = e.clientY + 'px';
    }
  }
  drop(e: PointerEvent, c: Piece) {
    if (!e.isPrimary) return;
    const d = this.drag;
    this.drag = undefined;
    if (!d?.ghost) return;
    d.ghost.remove();
    this.dragged = true;
    if (e.type === 'pointercancel') return;
    const box = this.root.querySelector('.home .field')!.getBoundingClientRect();
    if (
      e.clientY >= box.top &&
      e.clientY <= box.bottom &&
      e.clientX >= box.left &&
      e.clientX <= box.right &&
      this.match().can(c)
    )
      this.use(c);
    else this.mix().cue('slide');
  }
  private async initPixi() {
    const host = this.effectsHost()?.nativeElement;
    if (!host || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    try {
      const { Application, Graphics } = await import('pixi.js');
      if (!host.isConnected) return;
      const app = new Application();
      await app.init({
        resizeTo: host,
        backgroundAlpha: 0,
        antialias: true,
        autoDensity: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
        preference: 'webgl',
      });
      if (!host.isConnected) {
        app.destroy({ removeView: true });
        return;
      }
      this.pixiApp = app;
      app.canvas.className = 'tabletop__pixi-canvas';
      app.canvas.setAttribute('aria-hidden', 'true');
      host.appendChild(app.canvas);
      const rain = Array.from({ length: 72 }, () => ({
        x: Math.random() * host.clientWidth,
        y: Math.random() * host.clientHeight,
        speed: 3 + Math.random() * 7,
        length: 6 + Math.random() * 15,
      }));
      const mist = Array.from({ length: 6 }, (_, index) => ({
        x: (host.clientWidth * index) / 5,
        y: host.clientHeight * (0.35 + Math.random() * 0.28),
        phase: Math.random() * Math.PI * 2,
        radius: 45 + Math.random() * 90,
      }));
      const sparks: Array<{
        node: InstanceType<typeof Graphics>;
        x: number;
        y: number;
        vx: number;
        vy: number;
        age: number;
        life: number;
      }> = [];
      const layer = new Graphics();
      app.stage.addChild(layer);
      const tick = (ticker: { deltaTime: number }) => {
        const w = host.clientWidth;
        const h = host.clientHeight;
        const delta = ticker.deltaTime;
        layer.clear();
        for (const drop of rain) {
          drop.x += 0.65 * delta;
          drop.y += drop.speed * delta;
          if (drop.y > h + 18) {
            drop.y = -drop.length;
            drop.x = Math.random() * w;
          }
          layer
            .moveTo(drop.x, drop.y)
            .lineTo(drop.x - 2, drop.y + drop.length)
            .stroke({ color: 0xd4e9e9, alpha: 0.2, width: 1 });
        }
        for (const puff of mist) {
          puff.phase += 0.002 * delta;
          const x = (puff.x + Math.sin(puff.phase) * 48 + w) % (w + 1);
          layer
            .ellipse(x, puff.y, puff.radius, 13 + puff.radius * 0.08)
            .fill({ color: 0xb9d3d0, alpha: 0.035 });
        }
        for (let i = sparks.length - 1; i >= 0; i--) {
          const spark = sparks[i];
          spark.age += delta;
          spark.x += spark.vx * delta;
          spark.y += spark.vy * delta;
          spark.vy += 0.1 * delta;
          spark.node.position.set(spark.x, spark.y);
          spark.node.alpha = Math.max(0, 1 - spark.age / spark.life);
          if (spark.age >= spark.life) {
            app.stage.removeChild(spark.node);
            spark.node.destroy();
            sparks.splice(i, 1);
          }
        }
      };
      app.ticker.maxFPS = 30;
      app.ticker.add(tick);
      this.removePixiTicker = () => app.ticker.remove(tick);
      this.spawnSparks = (x, y) => {
        for (let i = 0; i < 16; i++) {
          const node = new Graphics()
            .circle(0, 0, 1.5 + Math.random() * 2.5)
            .fill({ color: i % 3 ? 0x9fe0d6 : 0xff9a68 });
          app.stage.addChild(node);
          sparks.push({
            node,
            x,
            y,
            vx: (Math.random() - 0.5) * 5,
            vy: -1 - Math.random() * 4,
            age: 0,
            life: 22 + Math.random() * 16,
          });
        }
      };
    } catch (error) {
      console.warn('Los efectos PixiJS no se pudieron iniciar.', error);
    }
  }

  private spawnSparks?: (x: number, y: number) => void;
  private async animate(selector: string, from: object, to: object) {
    if (
      typeof window === 'undefined' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const gsap = (await import('gsap')).gsap;
    const target = this.boardRoot()?.nativeElement.querySelectorAll(selector);
    if (target?.length) gsap.fromTo(target, from, to);
  }
}
