// Vizor Space: everyday AR tools that share one engine and one saved library.
import * as THREE from 'three';
import { XREngine, SurfaceEngine, xrSupported, askMotion } from './engine.js';
import * as lib from './library.js';
import { snapCorner } from './snap.js';

const $ = id => document.getElementById(id);
const ICON = p => `<svg viewBox="0 0 24 24">${p}</svg>`;
let XR = false;
const S = { E: null, tool: null, labels: [], objs: [], cleanup: [], calib: null };

// ---------------- helpers ----------------
function show(id) { for (const s of ['home', 'ar', 'level']) $(s).hidden = s !== id; if (id === 'home') renderHome(); }
function hint(t, ms) { const h = $('hint'); h.hidden = !t; if (t) h.textContent = t; clearTimeout(hint.t); if (t && ms) hint.t = setTimeout(() => { h.hidden = true; }, ms); }
function toast(t) { const el = $('toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 2200); }
function panel(btns) { // [{label, on, go, fn}]
  const p = $('panel'); p.innerHTML = '';
  for (const b of btns) { if (!b) continue; const el = document.createElement('button'); el.className = 'chip' + (b.on ? ' on' : '') + (b.go ? ' go' : ''); el.textContent = b.label; el.onclick = e => { e.stopPropagation(); b.fn(); }; p.append(el); }
}
function sheet(html, bind) { const c = $('sheetCard'); c.innerHTML = html; $('sheet').hidden = false; bind?.(c); }
function closeSheet() { $('sheet').hidden = true; }
$('sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function fmtLen(m) { if (m == null) return '?'; return m < 1 ? `${(m * 100).toFixed(m < .1 ? 1 : 0)} cm` : `${m.toFixed(2)} m`; }
function label(text, pos, cls = '') { const el = document.createElement('div'); el.className = 'lbl ' + cls; el.textContent = text; $('labels').append(el); const L = { el, pos, text }; S.labels.push(L); return L; }
function dropLabel(L) { L.el.remove(); S.labels = S.labels.filter(x => x !== L); }
function viewRect() { return S.E?.kind === 'surface' ? $('wrap').getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight }; }
function placeLabels() {
  const r = viewRect(), vis = S.E.kind === 'xr' || S.E.surface?.visible;
  for (const L of S.labels) { const p = S.E.project(L.pos); const ok = vis && p.front && !L.hide; L.el.style.display = ok ? '' : 'none'; if (ok) { L.el.style.left = r.left + p.x * r.width + 'px'; L.el.style.top = r.top + p.y * r.height + 'px'; } }
}
const mat = c => new THREE.MeshStandardMaterial({ color: c, roughness: .35 });
function dot(size, c = '#ffffff') { const m = new THREE.Mesh(new THREE.SphereGeometry(size, 16, 12), mat(c)); return m; }
function rod(a, b, r, color) { // a visible thick line between two points
  const d = new THREE.Vector3().subVectors(b, a), len = d.length(), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, Math.max(len, 1e-6), 8), new THREE.MeshBasicMaterial({ color, depthTest: false }));
  m.position.copy(a).addScaledVector(d, .5); if (len > 1e-6) m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()); m.renderOrder = 3; return m;
}
function unit() { return S.E.kind === 'xr' ? .01 : .02; } // marker size in space units (xr: metres; surface: about 1/2 of the distance to the surface)
const metres = () => S.E.metres; // metres per space unit, or null until the scale is known

// ---------------- tools ----------------
const TOOLS = {
  measure: { name: 'Measure', desc: 'Aim at corners and edges to measure lengths and gaps, like a tape measure in your phone.', icon: '<path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/>', engine: 'best' },
  remember: { name: 'Remember a spot', desc: 'Pin a note like "keys" or "call mum" to a real place, then find it again later.', icon: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>', engine: 'surface' },
  fit: { name: 'Will it fit?', desc: 'Place a true-size box for a sofa, fridge, desk or suitcase before you buy or move it.', icon: '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>', engine: 'best' },
  level: { name: 'Level', desc: 'Hang frames and shelves straight. Lay the phone flat or hold it against an edge.', icon: '<rect x="2" y="8" width="20" height="8" rx="3"/><circle cx="12" cy="12" r="2"/><path d="M8 8v8M16 8v8"/>' },
  read: { name: 'Read and solve', desc: 'Point at a maths problem or any text to solve, read aloud or convert units.', icon: '<path d="M4 5h11a3 3 0 0 1 3 3v11H7a3 3 0 0 1-3-3z"/><path d="M8 9h6M8 13h6"/>' },
};

// ---------------- home ----------------
$('tools').innerHTML = Object.entries(TOOLS).map(([id, t]) => `<button class="tool" data-id="${id}"><span class="ic">${ICON(t.icon)}</span><b>${t.name}</b><span>${t.desc}</span></button>`).join('');
$('tools').addEventListener('click', e => { const b = e.target.closest('.tool'); if (b) openTool(b.dataset.id); });
xrSupported().then(v => { XR = v; $('mode').textContent = v ? 'Full room tracking' : 'Surface tracking'; });
$('accText').innerHTML = `On Android phones with Chrome, Vizor uses the phone's built-in room tracking, which is the same tracking native AR apps use. On iPhone, browsers can't reach Apple's room tracking, so Vizor tracks one surface at a time with its own code. On rendered test video, pinned points stayed within about 1 to 5 pixels while the camera walked, shook and circled, and came back within about 1 pixel after looking away. It hasn't been checked on many real phones yet. For lengths on iPhone, set the scale once with a bank card or a sheet of A4 paper. Use a tape measure before you cut or drill.`;

async function renderHome() {
  let items = []; try { items = await lib.list(); } catch {}
  $('count').textContent = items.length ? `${items.length} saved` : '';
  $('items').innerHTML = items.length ? items.map(it => `<button class="item" data-id="${it.id}">${it.thumb ? `<img src="${it.thumb}" alt="">` : `<span class="ph">${{ measure: '📏', spot: '📍', fit: '📦' }[it.kind] || '•'}</span>`}<span><b>${esc(it.title)}</b><small>${esc(it.sub || '')}</small></span><em>${lib.when(it.at)}</em></button>`).join('')
    : `<div class="empty">Things you measure, check or pin show up here, so you can look back or find them again.</div>`;
}
$('items').addEventListener('click', async e => {
  const b = e.target.closest('.item'); if (!b) return;
  const it = await lib.get(b.dataset.id); if (!it) return;
  sheet(`${it.thumb ? `<img src="${it.thumb}" alt="">` : ''}<h3>${esc(it.title)}</h3><p>${esc(it.detail || it.sub || '')}</p>
    <div class="acts">${it.kind === 'spot' && it.data?.spot ? '<button class="go" data-a="find">Find it again</button>' : ''}${navigator.share ? '<button data-a="share">Share</button>' : ''}<button data-a="del">Delete</button></div>`, c => {
    c.querySelector('[data-a=find]')?.addEventListener('click', () => { closeSheet(); openTool('remember', { spot: it }); });
    c.querySelector('[data-a=share]')?.addEventListener('click', async () => { try { const files = []; if (it.thumb) { const blob = await (await fetch(it.thumb)).blob(); files.push(new File([blob], 'vizor.jpg', { type: 'image/jpeg' })); } await navigator.share({ title: it.title, text: `${it.title}\n${it.detail || it.sub || ''}`, ...(files.length && navigator.canShare?.({ files }) ? { files } : {}) }); } catch {} });
    c.querySelector('[data-a=del]').addEventListener('click', async () => { await lib.remove(it.id); closeSheet(); renderHome(); });
  });
});

// ---------------- AR session ----------------
async function openTool(id, opts = {}) {
  if (id === 'level') return openLevel();
  if (id === 'read') { location.href = '../?lens=solve'; return; }
  const tool = TOOLS[id]; S.tool = id; S.opts = opts;
  await askMotion(); // iPhone shows the motion prompt only from a tap, so ask now
  show('ar'); $('toolName').textContent = tool.name; $('q').textContent = 'Starting'; $('labels').innerHTML = ''; S.labels = []; panel([]); $('readout').hidden = true;
  const useXR = tool.engine === 'best' && XR;
  const E = S.E = useXR ? new XREngine($('ov')) : new SurfaceEngine($('ov'));
  $('aim').hidden = !useXR; $('loupe').hidden = true; $('stage').hidden = useXR;
  try { if (useXR) await E.start($('gl')); else await E.start($('gl'), $('vid'), $('wrap')); }
  catch (e) { hint('The camera could not start. Allow camera access for this site, then try again.'); console.warn(e); return; }
  E.on('state', st => onState(st));
  E.on('ended', () => leave());
  E.onFrame(() => { placeLabels(); quality(); drawLoupe(); TOOL[id].frame?.(); });
  TOOL[id].start(opts);
  onState(E.state);
}
function quality() {
  const E = S.E, q = $('q');
  if (E.kind === 'xr') { q.textContent = E.state === 'tracking' ? 'Room tracking' : 'Move the phone slowly to scan'; q.className = E.state === 'tracking' ? 'ok' : 'bad'; return; }
  if (!E.anchor) { q.textContent = 'Tap a surface to start'; q.className = ''; return; }
  if (E.state === 'lost') { q.textContent = 'Searching for the surface'; q.className = 'bad'; return; }
  const k = E.quality; if (k) { q.textContent = `Locked · ${k.pts} points${k.gyro ? ' · motion sensor' : ''}`; q.className = 'ok'; }
}
function onState(st) {
  const E = S.E;
  if (E.kind === 'xr') { if (st === 'searching') hint('Move your phone slowly over the floor or table'); else if (st === 'tracking') TOOL[S.tool].ready?.(); return; }
  if (st === 'searching' && !S.opts.spot) hint('Point at a table, desk, floor or wall with some texture, then tap it');
  if (st === 'lost') hint('Lost the surface. Point back at the same spot and it will be found again.');
  if (st === 'found') { hint('Found it again', 1600); TOOL[S.tool].found?.(); }
}
$('tap').addEventListener('pointerdown', e => {
  const E = S.E; if (!E) return;
  const r = viewRect(), u = (e.clientX - r.left) / r.width, v = (e.clientY - r.top) / r.height;
  if (E.kind === 'surface' && !E.anchor && !S.opts.spot) {
    if (!E.begin(u, v)) return hint('Not enough detail there. Try wood grain, a rug, a book or a patterned cloth.');
    TOOL[S.tool].ready?.(); return;
  }
  const h = E.hit(u, v); if (!h) return;
  if (S.calib) return;
  TOOL[S.tool].tap?.(h);
});
function leave() { S.E?.stop(); S.E = null; S.calib = null; S.found = false; for (const f of S.cleanup) f(); S.cleanup = []; S.labels = []; $('labels').innerHTML = ''; closeSheet(); hint(''); show('home'); }
$('back').onclick = () => { if (S.E?.kind === 'xr') S.E.stop(); leave(); };

// Snapshot of the camera view with the AR drawing and labels on it (surface mode), for the library.
function snapshot(w = 480) {
  const E = S.E; if (E.kind !== 'surface') return null;
  const vid = $('vid'), vw = vid.videoWidth, vh = vid.videoHeight, sc = w / vw, c = document.createElement('canvas'); c.width = w; c.height = Math.round(vh * sc);
  const g = c.getContext('2d'); g.drawImage(vid, 0, 0, c.width, c.height);
  E.renderer.render(E.scene, E.camera); g.drawImage(E.renderer.domElement, 0, 0, c.width, c.height);
  g.font = `700 ${Math.round(w / 26)}px system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const L of S.labels) { const p = E.project(L.pos); if (!p.front || L.hide) continue; const x = p.x * c.width, y = p.y * c.height, tw = g.measureText(L.text).width + 14; g.fillStyle = L.el.classList.contains('pin') ? '#ff4f00' : '#fff'; g.beginPath(); g.roundRect(x - tw / 2, y - 14, tw, 28, 8); g.fill(); g.fillStyle = L.el.classList.contains('pin') ? '#fff' : '#111'; g.fillText(L.text, x, y + 1); }
  return c.toDataURL('image/jpeg', .78);
}

// ---------------- aiming: a centre crosshair with a zoomed view, snapped to the nearest real corner ----------------
const zc = document.createElement('canvas'), zg = zc.getContext('2d', { willReadFrequently: true });
function aimView() { const r = viewRect(); return { u: (innerWidth / 2 - r.left) / r.width, v: (innerHeight / 2 - r.top) / r.height }; }
function aimPoint() { // view position under the crosshair, refined to a corner within a few pixels when there is one
  let { u, v } = aimView(); const E = S.E; if (E.kind !== 'surface') return { u, v };
  const vid = $('vid'), vw = vid.videoWidth, vh = vid.videoHeight, R = 24, cx = u * vw, cy = v * vh;
  zc.width = zc.height = 2 * R; zg.drawImage(vid, cx - R, cy - R, 2 * R, 2 * R, 0, 0, 2 * R, 2 * R);
  const d = zg.getImageData(0, 0, 2 * R, 2 * R).data, g = new Uint8Array(4 * R * R); for (let i = 0; i < g.length; i++) g[i] = (d[4 * i] * 77 + d[4 * i + 1] * 150 + d[4 * i + 2] * 29) >> 8;
  const c = snapCorner(g, 2 * R, 2 * R, R, R, 6); if (c) { u = (cx - R + c.x) / vw; v = (cy - R + c.y) / vh; S.snapped = true; } else S.snapped = false;
  return { u, v };
}
function drawLoupe() {
  const L = $('loupe'); if (L.hidden || S.E?.kind !== 'surface') return;
  const vid = $('vid'), { u, v } = aimView(), vw = vid.videoWidth, vh = vid.videoHeight, R = 40, g = L.getContext('2d');
  g.imageSmoothingEnabled = false; g.drawImage(vid, u * vw - R, v * vh - R, 2 * R, 2 * R, 0, 0, L.width, L.height);
  g.strokeStyle = '#ff4f00'; g.lineWidth = 3; g.beginPath(); g.moveTo(L.width / 2, 0); g.lineTo(L.width / 2, L.height); g.moveTo(0, L.height / 2); g.lineTo(L.width, L.height / 2); g.stroke();
}
function hitAtAim() { const E = S.E; if (E.kind === 'xr') return E.hit(); const { u, v } = aimPoint(); return E.hit(u, v); }

// ---------------- scale (surface mode): measure something of known size once ----------------
function setScale(after) {
  sheet(`<h3>Set the scale</h3><p>Lay a bank card or a sheet of A4 paper flat on the surface. You'll aim at its four corners, one after another, going round the edge.</p>
    <div class="chips"><button data-k="card">Bank card</button><button data-k="a4">A4 paper</button><button data-k="letter">US Letter paper</button></div>
    <label>Or something else of known length (two ends), in cm</label><input id="cl" inputmode="decimal" placeholder="e.g. 30"><div class="acts"><button class="go" id="cgo">Use this length</button></div>`, c => {
    const go = cfg => { S.calib = { ...cfg, pts: [], m: [], after }; closeSheet(); $('aim').hidden = false; $('loupe').hidden = S.E.kind !== 'surface'; calibHint(); calibPanel(); };
    const R = { card: [.0856, .05398], a4: [.297, .21], letter: [.2794, .2159] };
    c.querySelectorAll('[data-k]').forEach(b => b.onclick = () => go({ rect: R[b.dataset.k] }));
    c.querySelector('#cgo').onclick = () => { const v = parseFloat(c.querySelector('#cl').value.replace(',', '.')); if (v > 0) go({ L: v / 100 }); };
  });
}
function calibHint() { const C = S.calib, n = C.rect ? 4 : 2; hint(`Aim at ${C.rect ? 'corner' : 'end'} ${C.pts.length + 1} of ${n}, then tap Add`); }
function calibPanel() { panel([{ label: 'Cancel', fn: () => { S.calib.m.forEach(x => S.E.unpin(x)); S.calib = null; hint(''); aimReset(); TOOL[S.tool].buttons?.(); } }, { label: 'Add', go: true, fn: () => { const h = hitAtAim(); if (h) calibTap(h); } }]); }
function calibTap(h) {
  const C = S.calib; C.pts.push(h.point.clone()); const m = dot(unit() * .35, '#ff4f00'); S.E.pin(m, h); C.m.push(m);
  const need = C.rect ? 4 : 2; if (C.pts.length < need) return calibHint();
  const P = C.pts, d = (i, j) => P[i].distanceTo(P[j]);
  let k;
  if (!C.rect) k = C.L / d(0, 1);
  else { // round the edge: sides 0-1, 1-2, 2-3, 3-0; the longer pair is the long side, whichever corner you started on
    const a = (d(0, 1) + d(2, 3)) / 2, b = (d(1, 2) + d(3, 0)) / 2, [L1, L2] = C.rect;
    k = a > b ? (L1 / a + L2 / b) / 2 : (L2 / a + L1 / b) / 2;
    const ratio = Math.max(a, b) / Math.min(a, b), want = L1 / L2; C.check = Math.abs(ratio / want - 1);
  }
  if (isFinite(k) && k > 0) S.E.metres = k;
  C.m.forEach(x => S.E.unpin(x)); S.calib = null;
  toast(C.check > .08 ? 'Scale set, but the shape looked skewed. Try again from straight above for better accuracy.' : 'Scale set. Sizes are now true to life.');
  hint(''); aimReset(); TOOL[S.tool].buttons?.(); C.after?.();
}
function aimReset() { if (S.E.kind !== 'xr' && S.tool !== 'measure') { $('aim').hidden = true; $('loupe').hidden = true; } }

// ---------------- tool behaviour ----------------
const TOOL = {};

// ----- Measure: aim the crosshair, tap Add (like Apple's Measure app) -----
TOOL.measure = (() => {
  let pts = [], segs = [], rods, band, live;
  const redraw = () => { rods.clear(); for (let i = 1; i < pts.length; i++) rods.add(rod(pts[i - 1].pos, pts[i].pos, unit() * .09, '#ff4f00')); };
  function relabel() {
    for (const s of segs) s.L.el.textContent = s.L.text = fmtLen(metres() ? s.d * metres() : null);
    const tot = segs.reduce((a, s) => a + s.d, 0);
    $('readout').hidden = !segs.length && !pts.length;
    $('readout').innerHTML = !metres() ? `<div class="big">Set the scale</div><small>Measure a bank card or A4 sheet once so lengths come out in centimetres</small>`
      : `<div class="big">${fmtLen(tot * metres())}</div><small>${segs.length > 1 ? `${segs.length} sides added up` : pts.length ? 'Aim at the next point and tap Add' : ''}</small>`;
  }
  function add(h) {
    const m = dot(unit() * .32, '#ffffff'); m.material.depthTest = false; m.renderOrder = 4; S.E.pin(m, h); const P = { pos: h.point.clone(), m }; pts.push(P);
    if (pts.length > 1) { const a = pts.at(-2).pos, b = P.pos, d = a.distanceTo(b); segs.push({ d, L: label('', a.clone().add(b).multiplyScalar(.5)) }); }
    redraw(); relabel();
  }
  function undo() { const P = pts.pop(); if (!P) return; S.E.unpin(P.m); if (segs.length >= pts.length && segs.length) dropLabel(segs.pop().L); redraw(); relabel(); }
  function clear() { while (pts.length) undo(); }
  return {
    start() {
      pts = []; segs = [];
      rods = new THREE.Group(); S.E.space.add(rods);
      band = rod(new THREE.Vector3(), new THREE.Vector3(0, 1, 0), unit() * .05, '#ffffff'); band.visible = false; S.E.space.add(band);
      live = label('', new THREE.Vector3(), 'dim'); live.hide = true;
      S.cleanup.push(() => { pts = []; segs = []; });
      this.buttons();
    },
    aimOn() { $('aim').hidden = false; $('loupe').hidden = S.E.kind !== 'surface'; },
    buttons() {
      if (S.E.kind === 'surface' && !S.E.anchor) return panel([]);
      this.aimOn();
      panel([{ label: 'Undo', fn: undo }, { label: 'Clear', fn: clear }, S.E.kind === 'surface' && { label: metres() ? 'Scale set ✓' : 'Set scale', on: !!metres(), fn: () => setScale(() => { relabel(); this.buttons(); }) }, { label: 'Save', fn: () => this.save() }, { label: 'Add point', go: true, fn: () => { const h = hitAtAim(); if (h) add(h); else toast('Aim at the surface'); } }]);
      relabel();
    },
    ready() { this.buttons(); hint(S.E.kind === 'xr' ? 'Aim the circle at where the length starts and tap Add point' : (metres() ? 'Aim at where the length starts and tap Add point' : 'First set the scale with a bank card or A4 sheet'), 5000); },
    frame() { // live length from the last point to the crosshair
      if (!pts.length || S.calib) { band.visible = false; live.hide = true; return; }
      const h = S.E.kind === 'xr' ? S.E.hit() : (() => { const { u, v } = aimView(); return S.E.hit(u, v); })();
      if (!h) { band.visible = false; live.hide = true; return; }
      const a = pts.at(-1).pos, d = new THREE.Vector3().subVectors(h.point, a), len = d.length();
      band.position.copy(a).addScaledVector(d, .5); band.scale.set(1, Math.max(len, 1e-6), 1); if (len > 1e-6) band.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); band.visible = true;
      live.pos.copy(a).add(h.point).multiplyScalar(.5); live.hide = false; live.el.textContent = live.text = fmtLen(metres() ? a.distanceTo(h.point) * metres() : null);
    },
    tap() { const h = hitAtAim(); if (h) add(h); }, // a tap anywhere also adds at the crosshair
    async save() {
      if (!segs.length) return toast('Measure something first');
      const tot = segs.reduce((a, s) => a + s.d, 0), mm = metres(), parts = segs.map(s => fmtLen(mm ? s.d * mm : null));
      live.hide = true;
      sheet(`<h3>Save this measurement</h3><label>Name</label><input id="nm" value="${esc(mm ? fmtLen(tot * mm) : 'Measurement')}"><div class="acts"><button class="go" id="ok">Save</button></div>`, c => {
        c.querySelector('#ok').onclick = async () => { await lib.save({ kind: 'measure', title: c.querySelector('#nm').value || 'Measurement', sub: parts.join(' + '), detail: `${segs.length} side${segs.length > 1 ? 's' : ''}: ${parts.join(', ')}. Total ${mm ? fmtLen(tot * mm) : 'unknown (scale not set)'}. Phone measuring is usually within a few percent; use a tape measure before you cut or drill.`, thumb: snapshot() }); closeSheet(); toast('Saved'); };
      });
    },
  };
})();

// ----- Remember a spot -----
TOOL.remember = (() => {
  let pins = [];
  function addPin(text, pos) {
    const g = new THREE.Group(), u = unit();
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(u * .08, u * .08, u * 3, 8), mat('#ffffff')); stick.position.y = u * 1.5; g.add(stick);
    const head = dot(u * .45, '#ff4f00'); head.position.y = u * 3; g.add(head);
    S.E.pin(g, { point: pos }); const L = label(text, pos.clone().add(new THREE.Vector3(0, u * 3.4, 0)), 'pin'); pins.push({ g, L, text, pos: pos.clone() });
  }
  function ask(h) {
    sheet(`<h3>What's here?</h3><div class="chips">${['Keys', 'Wallet', 'Glasses', 'Remote', 'Charger', 'Passport', 'Medicine', 'Note'].map(x => `<button>${x}</button>`).join('')}</div><input id="pt" placeholder="Or type a note, like call mum at 6"><div class="acts"><button class="go" id="ok">Pin it</button></div>`, c => {
      const done = t => { if (t) addPin(t, h.point); closeSheet(); TOOL.remember.buttons(); };
      c.querySelectorAll('.chips button').forEach(b => b.onclick = () => done(b.textContent));
      c.querySelector('#ok').onclick = () => done(c.querySelector('#pt').value.trim());
    });
  }
  return {
    start(opts) {
      pins = []; S.cleanup.push(() => { pins = []; });
      if (opts.spot) { this.find(opts.spot); return; }
      this.buttons();
    },
    buttons() { panel([{ label: 'Undo', fn: () => { const p = pins.pop(); if (p) { S.E.unpin(p.g); dropLabel(p.L); } this.buttons(); } }, { label: `Save spot${pins.length ? ` (${pins.length})` : ''}`, go: true, fn: () => this.save() }]); },
    ready() { hint('Tap where something is to pin a note to it', 4000); },
    tap(h) { if (!S.opts.spot || S.found) ask(h); },
    async save() {
      if (!pins.length) return toast('Pin something first');
      const spot = S.E.exportSpot(); const names = pins.map(p => p.text);
      sheet(`<h3>Save this spot</h3><label>Name</label><input id="nm" value="${esc(names[0] + (names.length > 1 ? ` and ${names.length - 1} more` : ''))}"><p style="margin-top:8px">To find it again, come back to the same place and point your phone at it from a similar angle.</p><div class="acts"><button class="go" id="ok">Save</button></div>`, c => {
        c.querySelector('#ok').onclick = async () => {
          await lib.save({ id: S.opts.spot?.id, kind: 'spot', title: c.querySelector('#nm').value || names[0], sub: names.join(', '), detail: `Pinned: ${names.join(', ')}.`, thumb: snapshot(), data: { spot, pins: pins.map(p => ({ text: p.text, pos: p.pos.toArray() })), metres: S.E.metres } });
          closeSheet(); toast('Saved. Open it from Saved to find it again.');
        };
      });
    },
    async find(item) {
      S.found = false;
      panel([{ label: 'Show saved photo', fn: () => sheet(`<img src="${item.thumb}" alt=""><h3>${esc(item.title)}</h3><p>Point your phone at this place from about the same angle.</p><div class="acts"><button class="go" id="ok">OK</button></div>`, c => c.querySelector('#ok').onclick = closeSheet) }]);
      hint('Point at the place where you saved this, from about the same angle');
      const ok = await S.E.findSpot(item.data.spot);
      if (!S.E) return;
      if (!ok) { hint('Could not find it yet. Check you are in the same place with similar light, or look at the saved photo.'); return; }
      S.found = true; S.E.metres = item.data.metres ?? null;
      for (const p of item.data.pins) addPin(p.text, new THREE.Vector3().fromArray(p.pos));
      hint(`Found ${item.data.pins.length === 1 ? 'it' : 'them'}`, 3000); this.buttons();
    },
  };
})();

// ----- Will it fit? -----
TOOL.fit = (() => {
  let dims = { w: .55, d: .40, h: .23, name: 'Carry-on suitcase' }, box = null, L = null, yaw = 0, qlook = null;
  const PRESETS = [['Carry-on suitcase', 55, 40, 23], ['Three-seat sofa', 210, 90, 85], ['Armchair', 85, 85, 90], ['Fridge', 70, 70, 180], ['Washing machine', 60, 60, 85], ['Desk', 120, 60, 75], ['55-inch TV', 123, 8, 71], ['Double bed', 140, 200, 50], ['Moving box', 60, 40, 40]];
  function choose(after) {
    sheet(`<h3>What do you want to fit?</h3><div class="chips">${PRESETS.map((p, i) => `<button data-i="${i}">${p[0]}</button>`).join('')}</div>
      <label>Or type its size in cm</label><div class="grid3"><input id="w" inputmode="decimal" placeholder="Width" value="${Math.round(dims.w * 100)}"><input id="d" inputmode="decimal" placeholder="Depth" value="${Math.round(dims.d * 100)}"><input id="h" inputmode="decimal" placeholder="Height" value="${Math.round(dims.h * 100)}"></div>
      <div class="acts"><button class="go" id="ok">Use this size</button></div>`, c => {
      const set = (n, w, d, h) => { dims = { name: n, w: w / 100, d: d / 100, h: h / 100 }; closeSheet(); after?.(); };
      c.querySelectorAll('[data-i]').forEach(b => b.onclick = () => set(...PRESETS[+b.dataset.i]));
      c.querySelector('#ok').onclick = () => { const v = id => parseFloat(c.querySelector('#' + id).value.replace(',', '.')); if (v('w') > 0 && v('d') > 0 && v('h') > 0) set('Custom box', v('w'), v('d'), v('h')); };
    });
  }
  function build() {
    const m = metres(), s = m ? 1 / m : 1, g = new THREE.Group();
    const geo = new THREE.BoxGeometry(dims.w * s, dims.h * s, dims.d * s);
    const body = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#ff4f00', transparent: true, opacity: .28, depthWrite: false })); body.position.y = dims.h * s / 2; g.add(body);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: '#ffffff' })); edges.position.y = dims.h * s / 2; g.add(edges);
    return g;
  }
  async function appleAR() { // exact size through Apple's own AR viewer (needs no scale), built from the same box
    const [{ GLTFExporter }] = await Promise.all([import('../../vendor/GLTFExporter.js'), import('../../vendor/model-viewer.min.js')]);
    const sc = new THREE.Scene(); const g = new THREE.Mesh(new THREE.BoxGeometry(dims.w, dims.h, dims.d), new THREE.MeshStandardMaterial({ color: '#ff6a2a', transparent: true, opacity: .6 })); g.position.y = dims.h / 2; sc.add(g);
    const glb = await new Promise((ok, no) => new GLTFExporter().parse(sc, ok, no, { binary: true }));
    qlook ??= Object.assign(document.createElement('model-viewer'), {}); for (const [k, v] of Object.entries({ ar: '', 'ar-modes': 'quick-look webxr scene-viewer', 'ar-scale': 'fixed', style: 'position:fixed;width:1px;height:1px;opacity:0' })) qlook.setAttribute(k, v);
    if (!qlook.isConnected) document.body.append(qlook);
    qlook.src = URL.createObjectURL(new Blob([glb], { type: 'model/gltf-binary' }));
    await new Promise(r => qlook.addEventListener('load', r, { once: true }));
    if (qlook.canActivateAR) qlook.activateAR(); else toast('Apple AR is not available on this device');
  }
  return {
    start() { box = null; yaw = 0; S.cleanup.push(() => { box = null; }); choose(() => this.buttons()); this.buttons(); },
    buttons() {
      const iphone = /iPhone|iPad/.test(navigator.userAgent);
      panel([{ label: dims.name, fn: () => choose(() => { if (box) this.place(box.position); this.buttons(); }) }, box && { label: 'Turn 90°', fn: () => { yaw += Math.PI / 2; box.rotation.y = yaw; } },
        S.E.kind === 'surface' && !metres() && { label: 'Set scale', fn: () => setScale(() => { if (box) this.place(box.position); this.buttons(); }) },
        S.E.kind === 'surface' && iphone && { label: 'Exact size in Apple AR', fn: appleAR }, box && { label: 'Save', go: true, fn: () => this.save() }]);
    },
    ready() { hint(S.E.kind === 'xr' ? 'Aim the circle where it would go and tap' : metres() ? 'Tap where it would go' : 'Tap where it would go. Set the scale for true size, or open it in Apple AR.', 5000); },
    place(pos) {
      if (box) S.E.unpin(box); if (L) dropLabel(L);
      box = build(); box.rotation.y = yaw; S.E.pin(box, { point: pos.clone ? pos.clone() : pos, result: S.lastHit?.result });
      const s = metres() ? 1 / metres() : 1; L = label(`${Math.round(dims.w * 100)} × ${Math.round(dims.d * 100)} × ${Math.round(dims.h * 100)} cm${metres() ? '' : ' (scale not set)'}`, box.position.clone().add(new THREE.Vector3(0, dims.h * s + unit() * 2, 0)), 'dim');
      this.buttons();
    },
    tap(h) { S.lastHit = h; this.place(h.point); },
    async save() { await lib.save({ kind: 'fit', title: `${dims.name} check`, sub: `${Math.round(dims.w * 100)} × ${Math.round(dims.d * 100)} × ${Math.round(dims.h * 100)} cm`, detail: `${dims.name}, ${Math.round(dims.w * 100)} wide, ${Math.round(dims.d * 100)} deep, ${Math.round(dims.h * 100)} high (cm).`, thumb: snapshot() }); toast('Saved'); },
  };
})();

// ---------------- Level (motion sensors only) ----------------
const LV = { off: [0, 0], cur: [0, 0], f: [0, 0] };
function onOri(e) { if (e.beta == null) return; LV.cur = [e.gamma, e.beta]; }
async function openLevel() {
  try { if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) await DeviceOrientationEvent.requestPermission(); } catch {}
  addEventListener('deviceorientation', onOri); show('level'); $('lnote').textContent = 'If the numbers stay at zero, this browser has no motion sensor access.';
  const tick = () => {
    if ($('level').hidden) return;
    LV.f = LV.f.map((v, i) => v + (LV.cur[i] - v) * .2);
    let [x, y] = LV.f.map((v, i) => v - LV.off[i]); if (Math.abs(y) > 45) { x = 0; } // held on an edge: left-right is what matters
    $('lx').textContent = `${x.toFixed(1)}°`; $('ly').textContent = `${y.toFixed(1)}°`;
    const k = Math.min(1, Math.hypot(x, y) / 15), a = Math.atan2(y, x), R = 39;
    $('bub').style.transform = `translate(calc(-50% + ${Math.cos(a) * k * R}vmin), calc(-50% + ${Math.sin(a) * k * R}vmin))`;
    $('bub').classList.toggle('off', Math.hypot(x, y) > .5);
    if (LV.cur[0] || LV.cur[1]) $('lnote').textContent = Math.hypot(x, y) <= .5 ? 'Level' : '';
    requestAnimationFrame(tick);
  };
  tick();
}
$('lback').onclick = () => { removeEventListener('deviceorientation', onOri); show('home'); };
$('lzero').onclick = () => { LV.off = LV.f.slice(); };
$('lreset').onclick = () => { LV.off = [0, 0]; };

renderHome();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {});
window.vizorSpace = S;
