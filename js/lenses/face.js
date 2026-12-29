// Face FX: neon mesh, holo visor, face paint and laser eyes, driven by 478 face points and 52 expression scores.
import { LandmarkFilter, neon, path, dist } from '../util.js';
import { FaceLandmarker } from '../vision.js';
import { FACE } from '../face3d.js';

const filt = new LandmarkFilter(1.5, 40);
let sparks = [];

const shape = (bs, name) => bs?.categories.find(c => c.categoryName === name)?.score || 0;

export default {
  id: 'face', name: 'Face FX', tag: 'Play', facing: 'user',
  desc: 'Neon face mesh, holo visor, face paint and laser eyes that react to your expressions.',
  icon: '<circle cx="12" cy="12" r="9"/><path d="M8 10h.01M16 10h.01M8.5 15c2 1.6 5 1.6 7 0"/>',
  options: [{ id: 'mesh', label: 'Neon mesh' }, { id: 'visor', label: 'Holo visor' }, { id: 'paint', label: 'Face paint' }, { id: 'laser', label: 'Laser eyes' }],
  initial: () => ({ fx: 'mesh' }),
  isOn: (st, id) => st.fx === id,
  onOption(st, id) { st.fx = id; },
  needs: () => ['face'],
  reset() { filt.reset(); sparks = []; },
  frame(app, st, t) {
    const r = app.res.face, { ctx, view } = app, u = app.u;
    if (!r?.faceLandmarks?.length) { app.hint('Show your face to the camera'); sparks = []; return false; }
    const lm = filt.filter(r.faceLandmarks[0], t), bs = r.faceBlendshapes?.[0];
    const mouth = shape(bs, 'jawOpen'), brows = shape(bs, 'browInnerUp');
    const smile = (shape(bs, 'mouthSmileLeft') + shape(bs, 'mouthSmileRight')) / 2;
    const hue = (t / 30 + brows * 160) % 360;
    app.hint(st.fx === 'laser' ? 'Open your mouth to fire' : st.fx === 'mesh' ? 'Raise your eyebrows or open your mouth' : '');

    if (st.fx === 'mesh') {
      const col = `hsl(${hue},100%,62%)`;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = .55; ctx.strokeStyle = col; ctx.lineWidth = .7 * u; ctx.beginPath();
      for (const { start, end } of FaceLandmarker.FACE_LANDMARKS_TESSELATION) { const a = view.pt(lm[start]), b = view.pt(lm[end]); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
      ctx.stroke(); ctx.globalAlpha = 1;
      for (const k of ['oval', 'lipsOut', 'eyeR', 'eyeL', 'browR', 'browL']) neon(ctx, () => path(ctx, view, lm, FACE[k], !k.startsWith('brow')), col, 1.6 * u);
      for (const i of [FACE.irisR, FACE.irisL]) { const p = view.pt(lm[i]); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(p.x, p.y, (2.5 + smile * 4) * u, 0, 7); ctx.fill(); }
      ctx.globalCompositeOperation = 'source-over';
      if (mouth > .35) emit(view.pt(lm[13]), u, hue, 4);
    }
    if (st.fx === 'visor') {
      const L = app.layer(); L.show(['visor']); L.pose(lm, view);
      const p = view.pt(lm[234]), q = view.pt(lm[454]), x = Math.max(p.x, q.x) + 14 * u, y = view.y(lm[159].y);
      ctx.font = `600 ${11 * u}px Geist, system-ui`; ctx.fillStyle = '#9ff';
      ['ID SCAN OK', `MOOD ${smile > .4 ? 'HAPPY' : mouth > .3 ? 'SURPRISED' : 'CALM'}`, `FOCUS ${Math.round(80 + 20 * Math.sin(t / 700))}%`].forEach((s, i) => ctx.fillText(s, Math.min(x, app.W - 110 * u), y + i * 15 * u));
    }
    if (st.fx === 'paint') paint(ctx, view, lm, u, t);
    if (st.fx === 'laser') {
      const f = view.pt(lm[1]), c = view.pt(lm[168]);
      const power = Math.max(0, (mouth - .2) / .5);
      for (const i of [FACE.irisR, FACE.irisL]) {
        const e = view.pt(lm[i]);
        ctx.globalCompositeOperation = 'lighter';
        const g = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, 16 * u); g.addColorStop(0, '#fff'); g.addColorStop(.3, '#ff2a00'); g.addColorStop(1, 'rgba(255,0,0,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(e.x, e.y, 16 * u, 0, 7); ctx.fill();
        if (power > 0) {
          const ox = e.x - c.x, oy = e.y - c.y, on = Math.hypot(ox, oy) || 1, hx = f.x - c.x, hy = f.y - c.y, hn = Math.hypot(hx, hy) || 1;
          let dx = ox / on * .6 + hx / hn * .4, dy = oy / on * .6 + hy / hn * .4; const n = Math.hypot(dx, dy) || 1;
          const L = Math.hypot(app.W, app.H), tx = e.x + dx / n * L, ty = e.y + dy / n * L;
          neon(ctx, () => { ctx.moveTo(e.x, e.y); ctx.lineTo(tx, ty); }, '#ff2a00', (3 + power * 5) * u);
        }
        ctx.globalCompositeOperation = 'source-over';
      }
    }
    drawSparks(ctx, u);
    return true;
  },
  leave() { sparks = []; },
};

function paint(ctx, view, lm, u, t) {
  // Two-tone warrior paint: a band across the eyes and cheek stripes, blended into the skin.
  ctx.save();
  ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = .75;
  ctx.fillStyle = '#1b2a6b';
  ctx.beginPath(); path(ctx, view, lm, [127, 162, 21, 54, 103, 67, 109, 10, 338, 297, 332, 284, 251, 389, 356, 454, 346, 347, 348, 349, 350, 351, 6, 122, 121, 120, 119, 118, 117, 234]); ctx.fill();
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = .9;
  const w = dist(view.pt(lm[33]), view.pt(lm[263]));
  for (const [a, b] of [[50, 205], [280, 425]]) for (let k = 0; k < 3; k++) {
    const p = view.pt(lm[a]), q = view.pt(lm[b]), off = (k - 1) * w * .07;
    ctx.strokeStyle = '#ff4f00'; ctx.lineCap = 'round'; ctx.lineWidth = w * .035;
    ctx.beginPath(); ctx.moveTo(p.x + off, p.y - w * .05); ctx.lineTo(q.x + off, q.y + w * .05); ctx.stroke();
  }
  ctx.globalAlpha = .85; ctx.fillStyle = '#fff';
  for (const i of [FACE.irisR, FACE.irisL]) { const p = view.pt(lm[i]); ctx.beginPath(); ctx.arc(p.x, p.y - w * .16, w * .018, 0, 7); ctx.fill(); }
  ctx.restore();
}

function emit(p, u, hue, n) {
  for (let i = 0; i < n; i++) sparks.push({ x: p.x, y: p.y, vx: (Math.random() - .5) * 6 * u, vy: (1 + Math.random() * 3) * u, life: 1, hue: hue + Math.random() * 60 });
  if (sparks.length > 400) sparks.splice(0, sparks.length - 400);
}
function drawSparks(ctx, u) {
  if (!sparks.length) return;
  ctx.globalCompositeOperation = 'lighter';
  for (const s of sparks) {
    s.x += s.vx; s.y += s.vy; s.vy += .12 * u; s.life -= .02;
    ctx.globalAlpha = Math.max(0, s.life); ctx.fillStyle = `hsl(${s.hue},100%,65%)`;
    ctx.beginPath(); ctx.arc(s.x, s.y, 3 * u * s.life + .5, 0, 7); ctx.fill();
  }
  sparks = sparks.filter(s => s.life > 0);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
}
