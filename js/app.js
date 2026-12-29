// Vizor AR: app shell, camera, detection loop, capture.
import { View, LowLight } from './util.js';
import * as vision from './vision.js';
import { getLayer } from './face3d.js';
import face from './lenses/face.js';
import tryon from './lenses/tryon.js';
import hands from './lenses/hands.js';
import body from './lenses/body.js';
import posture from './lenses/posture.js';
import scan from './lenses/scan.js';
import solve from './lenses/solve.js';
import xray from './lenses/xray.js';
import paint from './lenses/paint.js';
import { openPlace, placeTile } from './place.js';
import * as progress from './progress.js';

const LENSES = [face, tryon, xray, solve, paint, hands, body, posture, scan];
const $ = id => document.getElementById(id);
const out = $('out'), ctx = out.getContext('2d'), vid = $('vid');
const view = new View();

const app = {
  ctx, view, src: null, mirror: false, facing: 'user', W: 0, H: 0, u: 1, lens: null,
  state: {}, res: {}, fps: 0,
  hint(text, warn = false) { const h = $('hint'); h.hidden = !text; if (text) { h.textContent = text; h.classList.toggle('warn', warn); } },
  hud(html) { if (this._hud !== html) { $('hud').innerHTML = html; this._hud = html; } },
  hudEl: () => $('hud'),
  layer() { const l = getLayer(); l.resize(app.W, app.H); app._used3d = true; return l; },
  isPhoto: () => app.src && app.src.tagName === 'IMG',
  refreshOptions: () => renderOptions(),
};
window.vizor = app; // handy for debugging from the console

// ---------- home ----------
const ICON = s => `<svg viewBox="0 0 24 24">${s}</svg>`;
$('lensGrid').innerHTML = [...LENSES, placeTile].map(l =>
  `<button class="tile" data-lens="${l.id}"><span class="ic">${ICON(l.icon)}</span><b>${l.name}</b><span>${l.desc}</span><em>${l.tag}</em></button>`).join('');
$('lensGrid').addEventListener('click', e => { const b = e.target.closest('.tile'); if (b) go(b.dataset.lens); });
$('startBtn').onclick = () => go(progress.lastLens() || 'face');
for (const id of ['photoIn', 'photoIn2', 'photoIn3']) $(id).addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) usePhoto(f); });

const framed = (() => { try { return window.top !== window; } catch { return true; } })();
if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) $('envNote').textContent = 'The live camera needs a secure https link. You can still try every lens on a photo.';
else if (!vision.glOK()) $('envNote').textContent = 'This browser has 3D graphics (WebGL) turned off, so the tracking lenses cannot run here. On iPhone, Lockdown Mode does this.';
else if (framed) $('envNote').textContent = 'In this preview window the camera may be blocked. Try a lens on a photo, or open the installed site for the live camera.';

let deferredInstall;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; $('installBtn').hidden = false; });
$('installBtn').onclick = async () => { if (!deferredInstall) return; deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; $('installBtn').hidden = true; };
if ('serviceWorker' in navigator && location.protocol === 'https:' && !framed) navigator.serviceWorker.register('sw.js').catch(() => {});

function go(id) {
  progress.visit(id);
  if (id === 'place') { show('place'); openPlace(() => show('home')); return; }
  openLens(id);
}
function show(which) { for (const s of ['home', 'cam', 'place']) $(s).hidden = s !== which; if (which !== 'cam') stopAll(); if (which === 'home') renderProgress(); }

// ---------- your progress: streak, this week's reps, solved problems (kept on this phone) ----------
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function renderProgress() {
  const el = $('progress'); if (!el) return;
  const last = progress.lastLens(), lens = [...LENSES, placeTile].find(l => l.id === last);
  if (lens) $('startBtn').textContent = 'Continue: ' + lens.name;
  if (!progress.hasAny()) { el.hidden = true; return; }
  const wk = progress.week(), max = Math.max(1, ...wk.map(d => d.n)), today = progress.repsOn(), sv = progress.solved();
  el.hidden = false;
  el.innerHTML = `<h2>Your progress</h2><div class="prog">
    <div class="stat"><b>${progress.streak()}</b><span>day streak</span></div>
    <div class="stat"><b>${today}</b><span>reps today</span></div>
    <div class="stat"><b>${progress.bestDay()}</b><span>best day</span></div>
    <div class="bars" aria-label="Reps over the last 7 days">${wk.map(d => `<i style="--h:${Math.round(d.n / max * 100)}%" title="${d.n} reps"><em>${d.label}</em></i>`).join('')}</div>
  </div>${sv.length ? `<h3>Solved recently</h3><ul class="solved">${sv.slice(0, 5).map(x => `<li><span>${esc(x.input)}</span><b>${esc(x.answer)}</b></li>`).join('')}</ul>` : ''}
  <p class="note">Saved on this phone only. <button class="linkish" id="clearProg">Clear</button></p>`;
  $('clearProg').onclick = () => { if (confirm('Clear your streak, reps and solved problems on this phone?')) { progress.clearAll(); renderProgress(); } };
}
renderProgress();

// ---------- camera ----------
let stream = null;
async function startCamera(facing) {
  stopStream();
  $('camErr').hidden = true;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) return camError('The live camera needs a secure https link, so it is off here. You can still try this lens on a photo.');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
  } catch (e) {
    return camError(e.name === 'NotAllowedError' ? 'Camera access is blocked. Allow the camera for this site in your browser settings, or try the lens on a photo.'
      : e.name === 'NotFoundError' ? 'No camera was found on this device. You can try the lens on a photo.'
      : 'The camera could not start (' + e.name + '). You can try the lens on a photo.');
  }
  app.facing = facing;
  const set = stream.getVideoTracks()[0].getSettings?.() || {};
  app.mirror = (set.facingMode || facing) === 'user';
  vid.srcObject = stream;
  try { await vid.play(); } catch {}
  app.src = vid; $('liveBtn').hidden = true;
  resetFilters();
}
function stopStream() { stream?.getTracks().forEach(t => t.stop()); stream = null; }
function camError(msg) { $('camErrMsg').textContent = msg; $('camErr').hidden = false; app.src = null; }
$('retryCam').onclick = () => startCamera(app.facing);
$('flipBtn').onclick = () => startCamera(app.facing === 'user' ? 'environment' : 'user');
$('liveBtn').onclick = () => startCamera(app.facing);
$('backBtn').onclick = () => show('home');

async function usePhoto(file) {
  if ($('cam').hidden) openLens(app.lens?.id || 'face', true);
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try { await img.decode(); } catch { return app.hint('That image could not be opened.', true); }
  stopStream();
  $('camErr').hidden = true;
  if (app.src?.tagName === 'IMG') URL.revokeObjectURL(app.src.src);
  app.src = img; app.mirror = false; $('liveBtn').hidden = false;
  resetFilters();
}

function resetFilters() { app.res = {}; app.lens?.reset?.(app); }

// ---------- lenses ----------
function openLens(id, noCamera = false) {
  const lens = LENSES.find(l => l.id === id) || LENSES[0];
  show('cam');
  setLens(lens);
  if (!noCamera) startCamera(lens.facing || 'user');
  cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
}
function setLens(lens) {
  app.lens?.leave?.(app);
  app.lens = lens; app._hud = null; $('hud').innerHTML = ''; app.hint('');
  app.state[lens.id] ??= lens.initial ? lens.initial() : {};
  $('lensName').textContent = lens.name;
  $('lensTabs').innerHTML = LENSES.map(l => `<button class="chip ${l === lens ? 'on' : ''}" data-id="${l.id}">${l.name}</button>`).join('');
  lens.enter?.(app);
  renderOptions();
  if (app.src === vid && lens.facing && lens.facing !== app.facing && lens.switchCamera) startCamera(lens.facing);
  resetFilters();
}
$('lensTabs').addEventListener('click', e => { const b = e.target.closest('.chip'); if (b) setLens(LENSES.find(l => l.id === b.dataset.id)); });

function renderOptions() {
  const L = app.lens, st = app.state[L.id];
  $('opts').innerHTML = (L.options || []).map(o => `<button class="chip ${L.isOn?.(st, o.id) ? 'on' : ''} ${o.action ? 'act' : ''}" data-id="${o.id}">${o.label}</button>`).join('');
  const sw = L.swatches?.(st);
  $('swatches').hidden = !sw;
  if (sw) $('swatches').innerHTML = sw.list.map(c => `<button class="sw ${c === sw.value ? 'on' : ''}" style="background:${c}" data-c="${c}" aria-label="Colour ${c}"></button>`).join('');
}
$('opts').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; app.lens.onOption(app.state[app.lens.id], b.dataset.id, app); renderOptions(); });
$('swatches').addEventListener('click', e => { const b = e.target.closest('.sw'); if (!b) return; app.lens.onSwatch(app.state[app.lens.id], b.dataset.c, app); renderOptions(); });
out.addEventListener('pointerdown', e => { const r = out.getBoundingClientRect(), k = out.width / r.width; app.lens?.onTap?.(app, (e.clientX - r.left) * k, (e.clientY - r.top) * k); });

// ---------- loading models ----------
const loadingNow = new Set(), failedAt = {};
function ensure(names) {
  for (const n of names) {
    if (vision.ready(n) || loadingNow.has(n) || performance.now() - (failedAt[n] || -1e9) < 20000) continue;
    loadingNow.add(n);
    $('loading').hidden = false; $('loadMsg').textContent = `Loading ${vision.label(n)} (${vision.sizeMB(n)} MB, once)`; $('loadBar').style.width = '2%';
    vision.load(n, p => { $('loadBar').style.width = Math.round(p * 100) + '%'; })
      .then(() => {}, err => { failedAt[n] = performance.now(); console.warn(err); app.hint('Could not load ' + vision.label(n) + '. Check your connection and try again.', true); })
      .finally(() => { loadingNow.delete(n); if (!loadingNow.size) $('loading').hidden = true; });
  }
  return names.every(vision.ready);
}

// ---------- frame loop ----------
const boost = new LowLight();
const segIn = document.createElement('canvas'), segCtx = segIn.getContext('2d', { willReadFrequently: true });
let raf = 0, lastVT = -1, lastPhoto = 0, frames = 0, fpsT = 0;
function size() {
  const r = out.getBoundingClientRect();
  let dpr = Math.min(devicePixelRatio || 1, 2);
  if (r.width * r.height * dpr * dpr > 1.8e6) dpr = Math.sqrt(1.8e6 / (r.width * r.height));
  const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
  if (out.width !== W || out.height !== H) { out.width = W; out.height = H; }
  app.W = W; app.H = H; app.u = Math.min(W, H) / 400 * 1.1;
}

function loop(t) {
  raf = requestAnimationFrame(loop);
  if ($('cam').hidden) return;
  size();
  const s = app.src;
  const sw = s?.videoWidth || s?.naturalWidth, sh = s?.videoHeight || s?.naturalHeight;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (!s || !sw) { ctx.fillStyle = '#111'; ctx.fillRect(0, 0, app.W, app.H); return; }
  view.set(app.W, app.H, sw, sh, app.mirror, app.isPhoto());
  if (app.isPhoto()) { ctx.fillStyle = '#0d0e10'; ctx.fillRect(0, 0, app.W, app.H); }
  const L = app.lens, st = app.state[L.id];
  const needs = L.needs(st, app);
  if (needs.length && !vision.glOK()) { // tracking cannot run at all in this browser: say why instead of searching forever
    view.apply(ctx); ctx.drawImage(s, 0, 0, sw, sh); ctx.setTransform(1, 0, 0, 1, 0, 0);
    app.hint('This browser has 3D graphics (WebGL) turned off, so tracking cannot run. On iPhone, turn off Lockdown Mode for this site, or open it in Safari or Chrome.', true);
    if ($('track').textContent !== 'Not supported here') { $('track').textContent = 'Not supported here'; $('track').classList.remove('ok'); }
    return;
  }
  const loaded = ensure(needs);
  const fresh = s === vid ? vid.currentTime !== lastVT : t - lastPhoto > 90;
  if (fresh) {
    lastVT = vid.currentTime; lastPhoto = t;
    frames++;
    if (loaded) {
      // Dim rooms: stretch levels before tracking so landmarks still lock. Object boxes need source pixels, so scan stays raw.
      const lit = boost.apply(s, sw, sh, t);
      app.boosted = lit !== s;
      for (const n of needs) {
        if (n === 'seg') {
          const w = 256, h = Math.round(256 * sh / sw);
          if (segIn.width !== w || segIn.height !== h) { segIn.width = w; segIn.height = h; }
          segCtx.drawImage(lit, 0, 0, w, h);
          app.res.seg = vision.run('seg', segIn) || app.res.seg;
        } else if (!L.throttle?.[n] || t - (app['_t' + n] || 0) > L.throttle[n]) {
          app['_t' + n] = t;
          const r = vision.run(n, n === 'scan' ? s : lit); if (r) app.res[n] = r;
        }
      }
    }
  }
  if (t - fpsT > 1000) { app.fps = Math.round(frames * 1000 / (t - fpsT)); frames = 0; fpsT = t; }
  app._used3d = false;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  if (!L.drawBase?.(app, st, t)) { view.apply(ctx); ctx.drawImage(s, 0, 0, sw, sh); ctx.setTransform(1, 0, 0, 1, 0, 0); }
  let found = false;
  if (loaded) found = L.frame(app, st, t);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  if (app._used3d) ctx.drawImage(getLayer().render(t), 0, 0);
  const tr = $('track');
  const txt = !loaded ? 'Loading' : found ? `Tracking · ${app.isPhoto() ? 'photo' : app.fps + ' fps'}` : 'Searching';
  if (tr.textContent !== txt) { tr.textContent = txt; tr.classList.toggle('ok', !!found && loaded); }
}

function stopAll() { stopRec(); stopStream(); cancelAnimationFrame(raf); app.lens?.leave?.(app); }

// ---------- capture ----------
let rec = null, holdTimer = 0, chunks = [];
const shutter = $('shutter');
shutter.addEventListener('pointerdown', e => {
  e.preventDefault(); shutter.setPointerCapture?.(e.pointerId);
  holdTimer = setTimeout(() => { holdTimer = 0; startRec(); }, 380);
});
shutter.addEventListener('pointerup', () => {
  if (holdTimer) { clearTimeout(holdTimer); holdTimer = 0; snap(); } else stopRec();
});
shutter.addEventListener('pointercancel', () => { clearTimeout(holdTimer); holdTimer = 0; stopRec(); });
shutter.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); snap(); } });

function snap() {
  out.toBlob(b => b && openSheet(b, 'vizor-' + Date.now() + '.jpg'), 'image/jpeg', .92);
}
function startRec() {
  if (!out.captureStream || !window.MediaRecorder) return app.hint('Video recording is not supported in this browser.', true);
  const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m)) || '';
  try { rec = new MediaRecorder(out.captureStream(30), type ? { mimeType: type, videoBitsPerSecond: 6e6 } : undefined); }
  catch { return app.hint('Video recording is not supported in this browser.', true); }
  chunks = [];
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  rec.onstop = () => { const t = rec.mimeType || type || 'video/webm'; const b = new Blob(chunks, { type: t }); rec = null; openSheet(b, 'vizor-' + Date.now() + (t.includes('mp4') ? '.mp4' : '.webm')); };
  rec.start(250); shutter.classList.add('rec');
}
function stopRec() { if (rec && rec.state !== 'inactive') rec.stop(); shutter.classList.remove('rec'); }

let sheetURL = null, sheetFile = null;
function openSheet(blob, name) {
  if (sheetURL) URL.revokeObjectURL(sheetURL);
  sheetURL = URL.createObjectURL(blob); sheetFile = new File([blob], name, { type: blob.type });
  $('sheetMedia').innerHTML = blob.type.startsWith('video') ? `<video src="${sheetURL}" controls playsinline autoplay loop muted></video>` : `<img src="${sheetURL}" alt="Your capture">`;
  $('saveBtn').href = sheetURL; $('saveBtn').download = name;
  $('shareBtn').hidden = !(navigator.canShare && navigator.canShare({ files: [sheetFile] }));
  $('sheet').hidden = false;
}
$('shareBtn').onclick = async () => { try { await navigator.share({ files: [sheetFile], title: 'Made with Vizor AR' }); } catch {} };
$('closeSheet').onclick = () => { $('sheet').hidden = true; };

// ---------- hero art: a rotating landmark mesh with a scan line ----------
{
  const c = $('heroArt'), g = c.getContext('2d');
  const pts = [];
  for (let i = 0; i < 420; i++) { const y = 1 - (i / 419) * 2, r = Math.sqrt(1 - y * y), a = i * 2.39996; pts.push([Math.cos(a) * r * .78, y * 1.02, Math.sin(a) * r * .8]); }
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function draw(t) {
    if (!$('home').hidden) {
      const w = c.clientWidth * 2, h = c.clientHeight * 2;
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      g.clearRect(0, 0, w, h);
      const R = Math.min(w, h) * .36, cx = w / 2, cy = h / 2, a = t / 2600, scan = Math.sin(t / 900);
      const P = pts.map(([x, y, z]) => { const X = x * Math.cos(a) + z * Math.sin(a), Z = -x * Math.sin(a) + z * Math.cos(a); return [cx + X * R, cy + y * R, Z, y]; });
      for (const [x, y, z, yy] of P) {
        const near = Math.abs(yy - scan) < .06, s = (z + 1.3) * (near ? 3.2 : 1.6) * (w / 600);
        g.fillStyle = near ? '#ff4f00' : `rgba(233,234,236,${.25 + (z + 1) * .35})`;
        g.beginPath(); g.arc(x, y, s, 0, 7); g.fill();
      }
      g.strokeStyle = '#ff4f00'; g.lineWidth = w / 300; g.globalAlpha = .9;
      g.beginPath(); g.ellipse(cx, cy + scan * R, Math.sqrt(Math.max(0, 1 - scan * scan)) * R * .82, R * .08, 0, 0, 7); g.stroke(); g.globalAlpha = 1;
      g.font = `600 ${w / 34}px Geist, system-ui`; g.fillStyle = '#e9eaec'; g.fillText('478 points · 60 fps', w * .06, h * .93);
    }
    if (!still) requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}

// ---------- deep links from home-screen shortcuts (?lens=hands) ----------
{
  const q = new URLSearchParams(location.search).get('lens');
  if (q && (q === 'place' || LENSES.some(l => l.id === q))) go(q);
}
