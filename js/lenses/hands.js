// Hands: pinch to draw in the air, energy orbs in open palms, light trails from fingertips.
import { FilterBank, neon, dist, clamp } from '../util.js';

const bank = new FilterBank(1.7, 80);
const COLORS = ['#ff4f00', '#28e0ff', '#ffe14d', '#7dff6a', '#ff4fd8', '#ffffff'];
const TIPS = [4, 8, 12, 16, 20];
let pinching = [], trails = [], current = [];

const palm = h => dist(h[0], h[9]);
const isPinch = (h, was) => dist(h[4], h[8]) / palm(h) < (was ? .42 : .3);
const openness = h => TIPS.slice(1).reduce((a, i) => a + dist(h[i], h[0]), 0) / 4 / palm(h);

export default {
  id: 'hands', name: 'Air Draw', tag: 'Play', facing: 'user',
  desc: 'Pinch your thumb and finger to draw in the air. Open a palm for an energy orb.',
  icon: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-1a5 5 0 0 1-4-2l-3-4a1.5 1.5 0 0 1 2.3-2L8 14"/>',
  options: [{ id: 'draw', label: 'Air draw' }, { id: 'orb', label: 'Energy orb' }, { id: 'lights', label: 'Finger lights' }, { id: 'undo', label: 'Undo', action: 1 }, { id: 'clear', label: 'Clear', action: 1 }],
  initial: () => ({ fx: 'draw', color: COLORS[0], strokes: [] }),
  isOn: (st, id) => st.fx === id,
  onOption(st, id) { if (id === 'undo') st.strokes.pop(); else if (id === 'clear') st.strokes = []; else st.fx = id; },
  swatches: st => st.fx === 'draw' ? { list: COLORS, value: st.color } : null,
  onSwatch(st, c) { st.color = c; },
  needs: () => ['hands'],
  reset() { bank.list.forEach(f => f.reset()); pinching = []; current = []; trails = []; },
  frame(app, st, t) {
    const { ctx, view } = app, u = app.u, r = app.res.hands;
    // keep each hand on the same filter and stroke by sorting on left/right
    const sorted = (r?.landmarks || []).map((l, i) => ({ l, k: r.handedness?.[i]?.[0]?.categoryName || '' })).sort((a, b) => a.k.localeCompare(b.k)).map(o => o.l);
    const hs = bank.apply(sorted, t);
    // strokes live in source coordinates, so they stay put when the screen resizes
    for (const s of st.strokes) drawStroke(ctx, view, s, u);
    if (!hs.length) {
      app.hint(st.fx === 'draw' ? 'Raise a hand, then pinch to draw' : 'Raise an open hand');
      current = []; pinching = []; return false;
    }
    app.hint('');
    const orbs = [];
    hs.forEach((h, i) => {
      if (st.fx === 'draw') {
        const was = pinching[i], now = isPinch(h, was);
        const tip = { x: (h[4].x + h[8].x) / 2, y: (h[4].y + h[8].y) / 2 };
        if (now && !was) { current[i] = { color: st.color, pts: [tip] }; st.strokes.push(current[i]); }
        else if (now && current[i]) { const last = current[i].pts.at(-1); if (Math.hypot(tip.x - last.x, tip.y - last.y) > .003) current[i].pts.push(tip); }
        else current[i] = null;
        pinching[i] = now;
        const p = view.pt(now ? tip : h[8]);
        ctx.strokeStyle = now ? st.color : '#fff'; ctx.lineWidth = 2.5 * u; ctx.globalAlpha = .9;
        ctx.beginPath(); ctx.arc(p.x, p.y, (now ? 6 : 12) * u, 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
      }
      if (st.fx === 'orb' && openness(h) > 1.55) {
        const c = [0, 5, 9, 13, 17].map(k => h[k]).reduce((a, p) => ({ x: a.x + p.x / 5, y: a.y + p.y / 5 }), { x: 0, y: 0 });
        const pc = view.pt(c), R = dist(view.pt(h[0]), view.pt(h[9])) * .55;
        orbs.push({ pc, R });
        orb(ctx, pc, R, t, h.map(p => view.pt(p)), u);
      }
      if (st.fx === 'lights') {
        trails[i] ??= TIPS.map(() => []);
        TIPS.forEach((k, j) => { const tr = trails[i][j]; tr.push(view.pt(h[k])); if (tr.length > 18) tr.shift();
          neon(ctx, () => tr.forEach((p, n) => n ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)), `hsl(${(j * 72 + t / 10) % 360},100%,60%)`, 3 * u); });
      }
    });
    if (orbs.length === 2) beam(ctx, orbs[0], orbs[1], t, u);
    if (st.fx === 'orb' && !orbs.length) app.hint('Open your palm wide');
    return true;
  },
};

function drawStroke(ctx, view, s, u) {
  if (s.pts.length < 2) return;
  const P = s.pts.map(p => view.pt(p));
  neon(ctx, () => {
    ctx.moveTo(P[0].x, P[0].y);
    for (let i = 1; i < P.length - 1; i++) { const m = { x: (P[i].x + P[i + 1].x) / 2, y: (P[i].y + P[i + 1].y) / 2 }; ctx.quadraticCurveTo(P[i].x, P[i].y, m.x, m.y); }
    ctx.lineTo(P.at(-1).x, P.at(-1).y);
  }, s.color, 4 * u);
}

function orb(ctx, c, R, t, pts, u) {
  ctx.globalCompositeOperation = 'lighter';
  const pulse = 1 + .08 * Math.sin(t / 120);
  const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, R * pulse);
  g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(.25, 'rgba(120,220,255,.85)'); g.addColorStop(.6, 'rgba(40,120,255,.35)'); g.addColorStop(1, 'rgba(40,120,255,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, R * pulse, 0, 7); ctx.fill();
  for (const k of TIPS) {
    const p = pts[k];
    neon(ctx, () => { ctx.moveTo(c.x, c.y); for (let s = 1; s <= 6; s++) { const f = s / 6, j = (Math.random() - .5) * R * .35 * (1 - f); ctx.lineTo(c.x + (p.x - c.x) * f + j, c.y + (p.y - c.y) * f + j); } }, '#5fd0ff', 1.4 * u);
  }
  ctx.globalCompositeOperation = 'source-over';
}

function beam(ctx, a, b, t, u) {
  ctx.globalCompositeOperation = 'lighter';
  const w = clamp((a.R + b.R) * .25, 4 * u, 40 * u) * (1 + .2 * Math.sin(t / 60));
  neon(ctx, () => { ctx.moveTo(a.pc.x, a.pc.y); ctx.lineTo(b.pc.x, b.pc.y); }, '#7ae0ff', w);
  ctx.globalCompositeOperation = 'source-over';
}
