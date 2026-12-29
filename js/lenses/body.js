// Body FX: background swap (blur, studio, space, your photo), glowing aura and a neon skeleton.
import { LandmarkFilter, MaskCanvas, neon, hexRgb } from '../util.js';
import { PoseLandmarker } from '../vision.js';

const filt = new LandmarkFilter(1.7, 80);
const person = new MaskCanvas(), auraMask = new MaskCanvas();
const layer = document.createElement('canvas'), lg = layer.getContext('2d');
const small = document.createElement('canvas'), sg = small.getContext('2d');
let bgCache = { key: '' }, bgImg = null;

export default {
  id: 'body', name: 'Body FX', tag: 'Play', facing: 'user',
  desc: 'Swap your background, add a glowing aura or a neon skeleton that follows your moves.',
  icon: '<circle cx="12" cy="4.5" r="2"/><path d="M12 7v7M8 21l4-7 4 7M6 10l6-2 6 2"/>',
  options: [{ id: 'bg-none', label: 'Real background' }, { id: 'bg-blur', label: 'Blur' }, { id: 'bg-studio', label: 'Studio' }, { id: 'bg-space', label: 'Space' }, { id: 'bg-photo', label: 'Your photo' }, { id: 'aura', label: 'Aura' }, { id: 'skeleton', label: 'Neon skeleton' }],
  initial: () => ({ bg: 'bg-space', aura: true, skeleton: false }),
  isOn: (st, id) => id.startsWith('bg-') ? st.bg === id : st[id],
  onOption(st, id, app) {
    if (id === 'bg-photo') return pickPhoto(st, app);
    if (id.startsWith('bg-')) st.bg = id; else st[id] = !st[id];
  },
  needs: st => [...(st.bg !== 'bg-none' || st.aura ? ['seg'] : []), ...(st.skeleton ? ['pose'] : [])],
  reset() { filt.reset(); },
  drawBase(app, st, t) {
    const seg = app.res.seg, { ctx, view, W, H } = app;
    if (!seg || (st.bg === 'bg-none' && !st.aura)) return false;
    // 1. background
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (st.bg === 'bg-none') { view.apply(ctx); ctx.drawImage(app.src, 0, 0, view.sw, view.sh); ctx.setTransform(1, 0, 0, 1, 0, 0); }
    else if (st.bg === 'bg-blur') {
      const w = Math.max(16, Math.round(W / 24)), h = Math.max(16, Math.round(H / 24));
      small.width = w; small.height = h;
      sg.setTransform(w / W, 0, 0, h / H, 0, 0); view.apply({ setTransform: (a, b, c, d, e, f) => sg.setTransform(a * w / W, b, c, d * h / H, e * w / W, f * h / H) });
      sg.drawImage(app.src, 0, 0, view.sw, view.sh);
      ctx.imageSmoothingEnabled = true; ctx.drawImage(small, 0, 0, W, H);
    } else ctx.drawImage(background(st.bg, W, H), 0, 0);
    // 2. aura behind the person
    if (st.aura) {
      const hue = (t / 20) % 360, c = auraMask.paint(seg, [0], hexRgb(hsl(hue)), 1, true);
      view.apply(ctx); ctx.globalCompositeOperation = 'lighter';
      for (let i = 3; i >= 1; i--) {
        const k = 1 + i * .035 + .01 * Math.sin(t / 200), w = view.sw * k, h = view.sh * k;
        ctx.globalAlpha = .22; ctx.drawImage(c, (view.sw - w) / 2, (view.sh - h) / 2 - i * view.sh * .01, w, h);
      }
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    // 3. the person, cut out with the segmentation mask
    if (layer.width !== W || layer.height !== H) { layer.width = W; layer.height = H; }
    lg.setTransform(1, 0, 0, 1, 0, 0); lg.globalCompositeOperation = 'source-over'; lg.clearRect(0, 0, W, H);
    view.apply(lg); lg.drawImage(app.src, 0, 0, view.sw, view.sh);
    lg.globalCompositeOperation = 'destination-in'; lg.imageSmoothingEnabled = true;
    lg.drawImage(person.paint(seg, [0], [255, 255, 255], 1, true, .35, .7), 0, 0, view.sw, view.sh);
    ctx.drawImage(layer, 0, 0);
    return true;
  },
  frame(app, st, t) {
    let found = !!app.res.seg;
    if (st.skeleton) {
      const r = app.res.pose, { ctx, view } = app, u = app.u;
      if (r?.landmarks?.length) {
        const lm = filt.filter(r.landmarks[0], t), vis = i => (lm[i].visibility ?? 1) > .5;
        const col = hsl((t / 15) % 360);
        neon(ctx, () => { for (const { start, end } of PoseLandmarker.POSE_CONNECTIONS) if (start > 10 && vis(start) && vis(end)) { const a = view.pt(lm[start]), b = view.pt(lm[end]); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); } }, col, 3 * u);
        ctx.fillStyle = '#fff';
        lm.forEach((p, i) => { if (i > 10 && vis(i)) { const q = view.pt(p); ctx.beginPath(); ctx.arc(q.x, q.y, 3.5 * u, 0, 7); ctx.fill(); } });
        found = true;
      }
    }
    app.hint(found ? '' : 'Step back so the camera can see you');
    return found;
  },
};

function hsl(h) { const f = n => { const k = (n + h / 30) % 12, a = .9 * Math.min(.5, 1 - .5); return Math.round(255 * (.5 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); }; return '#' + f(0) + f(8) + f(4); }

function background(kind, W, H) {
  const key = kind + W + 'x' + H + (bgImg ? bgImg.src : '');
  if (bgCache.key === key) return bgCache.c;
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  if (kind === 'bg-studio') {
    const r = g.createRadialGradient(W / 2, H * .38, 0, W / 2, H * .45, Math.max(W, H) * .8);
    r.addColorStop(0, '#f4f4f2'); r.addColorStop(.6, '#cfd2d6'); r.addColorStop(1, '#8c9097'); g.fillStyle = r; g.fillRect(0, 0, W, H);
  } else if (kind === 'bg-photo' && bgImg) {
    const s = Math.max(W / bgImg.naturalWidth, H / bgImg.naturalHeight);
    g.drawImage(bgImg, (W - bgImg.naturalWidth * s) / 2, (H - bgImg.naturalHeight * s) / 2, bgImg.naturalWidth * s, bgImg.naturalHeight * s);
  } else {
    g.fillStyle = '#05060d'; g.fillRect(0, 0, W, H);
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < W * H / 900; i++) { g.globalAlpha = .3 + rnd() * .7; g.fillStyle = '#fff'; g.fillRect(rnd() * W, rnd() * H, rnd() * 2 + .5, rnd() * 2 + .5); }
    g.globalAlpha = 1;
    const px = W * .78, py = H * .22, R = Math.min(W, H) * .22;
    const p = g.createRadialGradient(px - R * .4, py - R * .4, R * .1, px, py, R); p.addColorStop(0, '#ffb27a'); p.addColorStop(.7, '#ff4f00'); p.addColorStop(1, '#3a0d00');
    g.fillStyle = p; g.beginPath(); g.arc(px, py, R, 0, 7); g.fill();
    g.strokeStyle = 'rgba(255,200,150,.6)'; g.lineWidth = R * .05; g.beginPath(); g.ellipse(px, py, R * 1.7, R * .35, -.35, 0, 7); g.stroke();
  }
  bgCache = { key, c };
  return c;
}

function pickPhoto(st, app) {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    const img = new Image(); img.src = URL.createObjectURL(f);
    try { await img.decode(); bgImg = img; st.bg = 'bg-photo'; bgCache.key = ''; app.refreshOptions(); } catch { app.hint('That image could not be opened.', true); }
  };
  inp.click();
}
