import type { Racer } from './circuit';

const styles = [
  ['Doble escape', '#79ceff', '#ff623d'],
  ['Derrape', '#ee94ff', '#ffc8e7'],
  ['Seis en línea', '#81afff', '#ff4758'],
  ['Vórtice', '#56ffd0', '#c7ff67'],
  ['Corte de turbo', '#ffc359', '#ff7324'],
  ['Onda de par', '#f3d09e', '#fc8e50'],
  ['Rebufo', '#8bf9ff', '#4d91ff'],
] as const;

export function signature(r: Racer) {
  let seed = 0;
  for (const c of r.id + r.name) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0;
  const kind = /i20\s*n\b/i.test(r.name)
    ? 0
    : /mx-?5/i.test(r.name)
      ? 1
      : /\bm3\b/i.test(r.name)
        ? 2
        : /golf.*gti/i.test(r.name)
          ? 3
          : r.engine?.diesel
            ? 5
            : r.engine?.turbo
              ? 4
              : r.grip > r.speed
                ? 1
                : 6;
  const [name, color, accent] = styles[kind];
  return {
    kind,
    seed,
    name,
    color,
    accent,
    bend: (seed % 2 ? 1 : -1) * (0.12 + (seed % 13) / 100),
    rays: 12 + (seed % 9) + 4 * (r.tier ?? 0),
  };
}

export const hitTime = 0.38;

export function launch(
  root: HTMLElement,
  source: HTMLElement,
  target: HTMLElement,
  r: Racer,
  blocked: boolean,
  damage: number,
  preview = false,
) {
  const a = source.getBoundingClientRect(),
    b = target.getBoundingClientRect();
  const x = preview ? root.clientWidth * 0.29 : a.x + a.width / 2,
    y = preview ? root.clientHeight * 0.58 : a.y + a.height / 2;
  const dx = preview ? root.clientWidth * 0.42 : b.x + b.width / 2 - x,
    dy = preview ? -root.clientHeight * 0.23 : b.y + b.height / 2 - y;
  const dist = Math.hypot(dx, dy),
    angle = Math.atan2(dy, dx);
  const { kind, color, accent, bend, rays, seed, name } = signature(r);
  if (preview) root.querySelector('canvas[data-preview]')?.remove();
  const layer = document.createElement('canvas');
  if (preview) layer.dataset['preview'] = '';
  const g = layer.getContext('2d');
  if (!g) return;
  const scale = Math.min(1.6, devicePixelRatio);
  layer.width = root.clientWidth * scale;
  layer.height = root.clientHeight * scale;
  layer.style.cssText =
    'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:16';
  layer.setAttribute('aria-hidden', 'true');
  root.append(layer);
  g.scale(scale, scale);
  const arc = Math.min(dist, 360) * bend * (kind === 1 ? 1.9 : kind === 6 ? 0.18 : 1);
  const curve = (q: number) =>
    Math.sin(Math.PI * q) * arc * (kind === 1 ? Math.cos(Math.PI * q) : 1);
  const dot = (u: number, v: number, radius: number, ink: string) => {
    g.fillStyle = ink;
    g.beginPath();
    g.arc(u, v, radius, 0, Math.PI * 2);
    g.fill();
  };
  const line = (u: number, v: number, u2: number, v2: number, w: number, ink: string) => {
    g.strokeStyle = ink;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(u, v);
    g.lineTo(u2, v2);
    g.stroke();
  };
  if (!preview) {
    const copy = source.cloneNode(true) as HTMLElement;
    copy.removeAttribute('data-id');
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    copy.style.cssText +=
      ';position:fixed;pointer-events:none;z-index:15;animation:none;left:' +
      a.x +
      'px;top:' +
      a.y +
      'px;width:' +
      a.width +
      'px;height:' +
      a.height +
      'px';
    root.append(copy);
    const frames = Array.from({ length: 21 }, (_, i) => {
      const q = i / 20,
        off = curve(q);
      return {
        transform:
          'translate(' +
          (q * dx - Math.sin(angle) * off) +
          'px,' +
          (q * dy + Math.cos(angle) * off) +
          'px) rotate(' +
          Math.sin(q * Math.PI) * bend * 90 +
          'deg) scale(' +
          (1 + 0.23 * Math.sin(q * Math.PI) - 0.5 * q * q) +
          ')',
        opacity: Math.min(1, (1 - q) * 4),
      };
    });
    const motion = copy.animate(frames, {
      duration: hitTime * 1000,
      easing: 'cubic-bezier(.36,0,.64,1)',
    });
    motion.onfinish = motion.oncancel = () => copy.remove();
  }
  const start = performance.now();
  function frame(now: number) {
    if (!layer.isConnected) return;
    const t = (now - start) / 1000,
      h = t - hitTime;
    if (h > 0.69) {
      layer.remove();
      return;
    }
    const p = Math.min(1, t / hitTime),
      q = p * p * (3 - 2 * p);
    g!.clearRect(0, 0, layer.width, layer.height);
    g!.save();
    g!.translate(x, y);
    g!.rotate(angle);
    g!.globalCompositeOperation = 'lighter';
    g!.lineCap = 'round';
    g!.shadowColor = color;
    g!.shadowBlur = 9;
    const count = [2, 2, 6, 3, 4, 1, 3][kind];
    for (let i = 0; i < count; i++) {
      const k = i - (count - 1) / 2;
      g!.beginPath();
      for (let j = 0; j <= 42; j++) {
        const u = (q * j) / 42;
        const spread =
          kind === 3
            ? Math.sin(13 * u + i * 2 + t * 8) * 23
            : kind === 4
              ? k * (1 - u) * 30
              : kind === 6
                ? k * 22 * (1 - u)
                : k * (kind === 2 ? 6 : 18);
        g!.lineTo(dist * u, curve(u) + spread);
      }
      g!.globalAlpha = Math.max(0, 1 - Math.max(0, h) * 3) * 0.82;
      g!.strokeStyle = i % 2 ? accent : color;
      g!.lineWidth = kind === 5 ? 10 : kind === 2 ? 2 : 4;
      g!.stroke();
    }
    if (h < 0) {
      dot(dist * q, curve(q), 8, 'white');
      for (let i = 0; i < 20; i++) {
        const u = Math.max(0, q - i * 0.023);
        g!.globalAlpha = (1 - i / 20) * 0.65;
        dot(
          dist * u,
          curve(u) + Math.sin(seed + i * 6.7) * 14,
          kind === 1 ? 14 : 3,
          i % 2 ? accent : color,
        );
      }
    } else {
      g!.translate(dist, 0);
      const f = h / 0.69;
      g!.globalAlpha = (1 - f) ** 2;
      g!.shadowBlur = 4;
      for (let i = 0; i < rays; i++) {
        const theta = i * 2.4 + seed,
          travel = (1 - (1 - f) ** 4) * (36 + ((i * 47 + seed) % 100));
        const u = Math.cos(theta) * travel,
          v = Math.sin(theta) * travel;
        line(u * 0.66, v * 0.66, u, v, 1 + (i % 3), blocked ? '#ffde87' : i % 3 ? color : accent);
      }
      for (let i = 0; i < (kind === 0 ? 3 : kind === 5 ? 4 : 2); i++) {
        const k = f - i * 0.095;
        if (k < 0) continue;
        g!.beginPath();
        g!.arc(kind === 0 ? -i * 14 : 0, 0, 10 + 95 * Math.sqrt(k), 0, Math.PI * 2);
        g!.strokeStyle = i % 2 ? accent : color;
        g!.lineWidth = (1 - k) * (kind === 5 ? 8 : 3);
        g!.stroke();
      }
    }
    g!.restore();
    g!.save();
    g!.textAlign = 'center';
    g!.font = 'italic 900 14px sans-serif';
    const label = blocked
      ? 'BANDERA AMARILLA'
      : name.toUpperCase() + (damage ? '   −' + damage : '');
    const w = g!.measureText(label).width + 24;
    const tx = Math.max(w / 2, Math.min(root.clientWidth - w / 2, x + dx)),
      ty = Math.max(32, y + dy - 28 - 38 * Math.max(0, h));
    g!.globalAlpha = Math.min(1, p * 4, Math.max(0, (0.69 - h) * 5));
    g!.fillStyle = '#081014eb';
    g!.fillRect(tx - w / 2, ty - 18, w, 26);
    g!.fillStyle = color;
    g!.fillRect(tx - w / 2, ty + 7, w, 2);
    g!.fillText(label, tx, ty);
    g!.restore();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
