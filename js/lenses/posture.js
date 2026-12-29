// Posture coach: compares your neck height and shoulder level with your own good posture,
// and nudges you (sound and vibration) after a few seconds of slouching.
import { LandmarkFilter, beep, clamp } from '../util.js';
import { addRep } from '../progress.js';

const filt = new LandmarkFilter(1.2, 30);
let badSince = 0, lastAlert = 0, calibT = 0, samples = [];

export default {
  id: 'posture', name: 'Body Coach', tag: 'Health', facing: 'user',
  desc: 'Posture alerts at your desk, plus a workout coach that counts squats, push-ups, curls and jumping jacks.',
  icon: '<circle cx="12" cy="5" r="2.5"/><path d="M12 8v8M8 21h8M7 11h10"/>',
  options: [{ id: 'm-posture', label: 'Posture' }, { id: 'm-squat', label: 'Squats' }, { id: 'm-pushup', label: 'Push-ups' }, { id: 'm-curl', label: 'Curls' }, { id: 'm-jacks', label: 'Jumping jacks' },
    { id: 'calib', label: 'Set my good posture', action: 1 }, { id: 'zero', label: 'Reset count', action: 1 }, { id: 'alerts', label: 'Sound' }],
  initial: () => ({ base: null, alerts: true, mode: 'posture', reps: 0, phase: 'up', note: '', low: 999 }),
  isOn: (st, id) => id === 'alerts' ? st.alerts : id === 'm-' + st.mode,
  onOption(st, id) {
    if (id.startsWith('m-')) { st.mode = id.slice(2); st.reps = 0; st.phase = 'up'; st.note = ''; st.low = 999; }
    if (id === 'zero') { st.reps = 0; st.phase = 'up'; }
    if (id === 'alerts') st.alerts = !st.alerts;
    if (id === 'calib') { st.base = null; calibT = performance.now(); samples = []; beep(880, 60); }
  },
  needs: () => ['pose'],
  reset() { filt.reset(); },
  frame(app, st, t) {
    const r = app.res.pose, { ctx, view } = app, u = app.u;
    if (!r?.landmarks?.length) { app.hint('Sit back so your head and shoulders are in view'); app.hud(''); return false; }
    const lm = filt.filter(r.landmarks[0], t);
    if (st.mode !== 'posture') return workout(app, st, lm, t);
    const P = i => ({ x: lm[i].x * view.sw, y: lm[i].y * view.sh });
    const L = P(11), R = P(12), N = P(0);
    if ((lm[11].visibility ?? 1) < .5 || (lm[12].visibility ?? 1) < .5) { app.hint('Both shoulders need to be in view'); return false; }
    const sw = Math.hypot(L.x - R.x, L.y - R.y), my = (L.y + R.y) / 2;
    const neck = (my - N.y) / sw;                                    // drops when the head sinks forward
    const tilt = Math.atan2(L.y - R.y, L.x - R.x) * 180 / Math.PI;    // shoulder slope in degrees
    const tiltDeg = Math.abs(Math.abs(tilt) > 90 ? 180 - Math.abs(tilt) : tilt);
    if (!st.base) {
      if (!calibT) calibT = t;
      samples.push(neck);
      app.hint('Sit up tall for 3 seconds');
      if (t - calibT > 3000) { samples.sort((a, b) => a - b); st.base = samples[Math.floor(samples.length / 2)]; calibT = 0; beep(990, 90); }
      drawLines(ctx, view, lm, '#fff', u);
      app.hud(`<div class="gauge"><b>${Math.max(0, 3 - Math.floor((t - calibT) / 1000))}</b><span>Learning your posture</span></div>`);
      return true;
    }
    const drop = Math.max(0, (st.base - neck) / st.base);
    const score = Math.round(clamp(100 - drop * 260 - Math.max(0, tiltDeg - 3) * 5, 0, 100));
    const good = score >= 70, col = good ? '#3ddc84' : '#ff4f00';
    drawLines(ctx, view, lm, col, u);
    if (good) badSince = 0; else badSince ||= t;
    const slouching = badSince && t - badSince > 4000;
    if (slouching && st.alerts && t - lastAlert > 15000) { lastAlert = t; beep(520, 220); navigator.vibrate?.([120, 80, 120]); }
    app.hint(slouching ? (tiltDeg > 6 ? 'Level your shoulders' : 'Lift your head and roll your shoulders back') : '', !!slouching);
    app.hud(`<div class="gauge"><b style="color:${good ? '#118a4a' : '#d63f00'}">${score}</b><span>Posture score</span></div><div class="gauge"><b>${tiltDeg.toFixed(0)}°</b><span>Shoulder tilt</span></div>`);
    return true;
  },
};

function drawLines(ctx, view, lm, col, u) {
  const a = view.pt(lm[11]), b = view.pt(lm[12]), n = view.pt(lm[0]), m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  ctx.lineCap = 'round'; ctx.strokeStyle = col; ctx.lineWidth = 5 * u;
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.moveTo(m.x, m.y); ctx.lineTo(n.x, n.y); ctx.stroke();
  ctx.fillStyle = '#fff'; for (const p of [a, b, n]) { ctx.beginPath(); ctx.arc(p.x, p.y, 6 * u, 0, 7); ctx.fill(); }
}

// ---------- workout coach: counts reps from joint angles, with a dead band so jitter never double-counts ----------
const V = (lm, i) => lm[i].visibility ?? 1;
function angle(lm, view, a, b, c) {
  const P = i => ({ x: lm[i].x * view.sw, y: lm[i].y * view.sh });
  const A = P(a), B = P(b), C = P(c);
  const v1 = Math.atan2(A.y - B.y, A.x - B.x), v2 = Math.atan2(C.y - B.y, C.x - B.x);
  let d = Math.abs(v1 - v2) * 180 / Math.PI; return d > 180 ? 360 - d : d;
}
// Picks the side of the body the camera sees best.
const side = (lm, L, R) => (L.reduce((a, i) => a + V(lm, i), 0) >= R.reduce((a, i) => a + V(lm, i), 0) ? L : R);
const RULES = {
  squat: { joints: lm => side(lm, [23, 25, 27], [24, 26, 28]), down: 100, up: 160, tip: 'Stand side-on, feet in view', deeper: 'Go a little lower' },
  pushup: { joints: lm => side(lm, [11, 13, 15], [12, 14, 16]), down: 95, up: 155, tip: 'Put the phone on the floor, side-on to you', deeper: 'Lower your chest more' },
  curl: { joints: lm => side(lm, [11, 13, 15], [12, 14, 16]), down: 55, up: 150, invert: 1, tip: 'Face the camera, elbows by your sides', deeper: 'Curl all the way up' },
};
function workout(app, st, lm, t) {
  const { ctx, view } = app, u = app.u;
  let msg = '', ang = 0;
  if (st.mode === 'jacks') {
    const vis = [0, 15, 16, 27, 28, 23, 24].every(i => V(lm, i) > .4);
    if (!vis) { app.hint('Step back so your whole body is in view'); return false; }
    const up = lm[15].y < lm[0].y && lm[16].y < lm[0].y, hipW = Math.abs(lm[23].x - lm[24].x), wide = Math.abs(lm[27].x - lm[28].x) > hipW * 1.7;
    const closed = lm[15].y > lm[11].y && lm[16].y > lm[12].y;
    if (st.phase === 'up' && up && wide) st.phase = 'open';
    else if (st.phase === 'open' && closed) { st.phase = 'up'; rep(st); }
    msg = st.phase === 'open' ? 'Arms down' : 'Jump out, arms up';
  } else {
    const R = RULES[st.mode], j = R.joints(lm);
    if (j.some(i => V(lm, i) < .5)) { app.hint(R.tip); drawSkeleton(ctx, view, lm, '#fff', u); return false; }
    ang = angle(lm, view, ...j);
    const bent = R.invert ? ang < R.down : ang < R.down, straight = ang > R.up;
    if (st.phase === 'up') { st.low = Math.min(st.low, ang); if (bent) st.phase = 'down'; else if (st.low < R.up - 25 && straight) { st.note = R.deeper; st.low = 999; } }
    else if (st.phase === 'down' && straight) { st.phase = 'up'; st.low = 999; st.note = ''; rep(st); }
    if (st.mode === 'pushup') { const hip = angle(lm, view, ...side(lm, [11, 23, 27], [12, 24, 28])); if (hip < 150) st.note = 'Keep your body in a straight line'; }
    msg = st.note || (st.phase === 'down' ? 'Now push back up' : 'Go down');
    const b = view.pt(lm[j[1]]);
    ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.beginPath(); ctx.roundRect(b.x + 14 * u, b.y - 14 * u, 52 * u, 26 * u, 13 * u); ctx.fill();
    ctx.fillStyle = '#111214'; ctx.font = `700 ${14 * u}px Geist, system-ui`; ctx.textBaseline = 'middle'; ctx.fillText(Math.round(ang) + '°', b.x + 22 * u, b.y);
  }
  drawSkeleton(ctx, view, lm, st.note ? '#ff4f00' : '#3ddc84', u);
  app.hint(msg, !!st.note);
  app.hud(`<div class="gauge"><b>${st.reps}</b><span>${{ squat: 'Squats', pushup: 'Push-ups', curl: 'Curls', jacks: 'Jumping jacks' }[st.mode]}</span></div>`);
  return true;
  function rep(s) { s.reps++; if (!app.isPhoto()) addRep(s.mode); if (s.alerts) beep(880, 80); navigator.vibrate?.(40); }
}
function drawSkeleton(ctx, view, lm, col, u) {
  const C = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];
  ctx.strokeStyle = col; ctx.lineWidth = 5 * u; ctx.lineCap = 'round'; ctx.beginPath();
  for (const [a, b] of C) if (V(lm, a) > .5 && V(lm, b) > .5) { const p = view.pt(lm[a]), q = view.pt(lm[b]); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); }
  ctx.stroke();
}
