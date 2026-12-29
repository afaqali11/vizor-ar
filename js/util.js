// Shared helpers: One Euro landmark smoothing, the camera-to-screen mapping, drawing.

// One Euro filter (Casiez et al. 2012): strong smoothing when still, low lag when moving.
export class LandmarkFilter {
  constructor(minCutoff = 1.0, beta = 6, dCutoff = 1.0) { Object.assign(this, { minCutoff, beta, dCutoff }); this.reset(); }
  reset() { this.x = null; this.dx = null; this.t = 0; }
  static alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
  filter(points, tMs) {
    const n = points.length * 3, t = tMs / 1000;
    const dt = t - this.t;
    if (!this.x || this.x.length !== n || dt <= 0 || dt > .5) {
      this.x = new Float32Array(n); this.dx = new Float32Array(n);
      points.forEach((p, i) => { this.x[i * 3] = p.x; this.x[i * 3 + 1] = p.y; this.x[i * 3 + 2] = p.z || 0; });
      this.t = t;
      return points.map(p => ({ ...p }));
    }
    this.t = t;
    const ad = LandmarkFilter.alpha(this.dCutoff, dt), out = new Array(points.length);
    for (let i = 0; i < points.length; i++) {
      const p = points[i], v = [p.x, p.y, p.z || 0], r = { ...p };
      for (let k = 0; k < 3; k++) {
        const j = i * 3 + k, d = (v[k] - this.x[j]) / dt;
        this.dx[j] += ad * (d - this.dx[j]);
        const a = LandmarkFilter.alpha(this.minCutoff + this.beta * Math.abs(this.dx[j]), dt);
        this.x[j] += a * (v[k] - this.x[j]);
      }
      r.x = this.x[i * 3]; r.y = this.x[i * 3 + 1]; r.z = this.x[i * 3 + 2];
      out[i] = r;
    }
    return out;
  }
}

// Filters for a varying list of tracked things (hands, faces), matched by index.
export class FilterBank {
  constructor(...args) { this.args = args; this.list = []; }
  apply(lists, t) {
    while (this.list.length < lists.length) this.list.push(new LandmarkFilter(...this.args));
    if (lists.length < this.list.length) this.list.slice(lists.length).forEach(f => f.reset());
    return lists.map((l, i) => this.list[i].filter(l, t));
  }
}

// Maps normalized source coordinates to canvas pixels, with "cover" cropping and mirroring.
export class View {
  set(W, H, sw, sh, mirror) {
    const s = Math.max(W / sw, H / sh);
    Object.assign(this, { W, H, sw, sh, mirror, s, ox: (W - sw * s) / 2, oy: (H - sh * s) / 2 });
  }
  x(nx) { const px = this.ox + nx * this.sw * this.s; return this.mirror ? this.W - px : px; }
  y(ny) { return this.oy + ny * this.sh * this.s; }
  pt(p) { return { x: this.x(p.x), y: this.y(p.y) }; }
  // Pixel-space 3D point for three.js (y up, z toward the viewer).
  p3(p) { return [this.x(p.x), -this.y(p.y), -(p.z || 0) * this.sw * this.s]; }
  // Puts ctx in source-pixel space, so drawImage(src, 0, 0, sw, sh) fills the view.
  apply(ctx) {
    if (this.mirror) ctx.setTransform(-this.s, 0, 0, this.s, this.W - this.ox, this.oy);
    else ctx.setTransform(this.s, 0, 0, this.s, this.ox, this.oy);
  }
  unit() { return Math.min(this.W, this.H) / 400; } // stroke scale that works on any screen
}

export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z || 0) + (b.z || 0)) / 2 });
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function path(ctx, view, lm, idx, close = true) {
  idx.forEach((i, k) => { const p = view.pt(lm[i]); k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
  if (close) ctx.closePath();
}

// Neon stroke made of layered lines (cheaper and more consistent than shadowBlur on phones).
export function neon(ctx, draw, color, width, core = '#fff') {
  ctx.lineCap = ctx.lineJoin = 'round';
  [[width * 3.2, .12], [width * 1.8, .3], [width, 1]].forEach(([w, a]) => {
    ctx.globalAlpha = a; ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); draw(); ctx.stroke();
  });
  ctx.globalAlpha = .9; ctx.strokeStyle = core; ctx.lineWidth = Math.max(1, width * .35); ctx.beginPath(); draw(); ctx.stroke();
  ctx.globalAlpha = 1;
}

export function label(ctx, text, x, y, u, bg = 'rgba(255,255,255,.9)', fg = '#111214') {
  ctx.font = `600 ${Math.round(13 * u)}px Geist, system-ui, sans-serif`;
  const w = ctx.measureText(text).width + 16 * u, h = 26 * u;
  ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2); ctx.fill();
  ctx.fillStyle = fg; ctx.textBaseline = 'middle'; ctx.fillText(text, x + 8 * u, y + h / 2 + .5);
  return w;
}

// Builds a canvas whose colour is `rgb` and alpha comes from a confidence mask.
export class MaskCanvas {
  constructor() { this.c = document.createElement('canvas'); this.g = this.c.getContext('2d'); }
  paint(seg, cats, rgb, gain = 1, invert = false) {
    const { w, h } = seg;
    if (!w) return null;
    if (this.c.width !== w || this.c.height !== h) { this.c.width = w; this.c.height = h; this.img = this.g.createImageData(w, h); }
    const d = this.img.data, n = w * h, m = cats.map(c => seg.conf[c]);
    for (let i = 0; i < n; i++) {
      let a = 0; for (const c of m) a += c[i];
      if (invert) a = 1 - a;
      const j = i * 4; d[j] = rgb[0]; d[j + 1] = rgb[1]; d[j + 2] = rgb[2]; d[j + 3] = a > 1 ? 255 : a * 255 * gain;
    }
    this.g.putImageData(this.img, 0, 0);
    return this.c;
  }
}

export const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
export const onceAudio = (() => { let ac; return () => (ac ??= new (window.AudioContext || window.webkitAudioContext)()); })();
export function beep(f = 660, ms = 140) {
  try { const ac = onceAudio(), o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; g.gain.value = .08; o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + ms / 1000); } catch {}
}
