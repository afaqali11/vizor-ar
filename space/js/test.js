// Vizor Space tracking test: camera + surface tracker + three.js overlay anchored on the surface.
import * as THREE from 'three';
import { SurfaceTracker, M3, surfacePose } from './surface-tracker.js';

const $ = id => document.getElementById(id);
const vid = $('vid'), wrap = $('wrap'), glc = $('gl');
const S = { tracker: null, tw: 0, th: 0, K: null, Kh: null, Khi: null, anchor: null, nRef: null, pins: [], lastT: 0, fps: 0, frames: 0, fpsT: 0 };
const grab = document.createElement('canvas'), gg = grab.getContext('2d', { willReadFrequently: true });

// ---------- phone sensors: gravity (which way is up) and gyro (how the phone turned since the last frame) ----------
const sens = { up: null, w: null, wT: 0, on: false };
function screenAngle() { return (screen.orientation?.angle ?? window.orientation ?? 0) * Math.PI / 180; }
function toCam(x, y, z) { // phone body axes -> camera axes (x right, y down, z forward) for the current screen rotation
  const a = screenAngle(), c = Math.cos(a), s = Math.sin(a), sx = c * x + s * y, sy = -s * x + c * y;
  return [sx, -sy, -z];
}
function onMotion(e) {
  const g = e.accelerationIncludingGravity; if (g && g.x != null) { const v = toCam(g.x, g.y, g.z), l = Math.hypot(...v); if (l > 5) sens.up = v.map(q => q / l); }
  const r = e.rotationRate; if (r && r.alpha != null) { const k = Math.PI / 180; sens.w = toCam(r.beta * k, r.gamma * k, r.alpha * k); sens.on = true; }
}
// Gyro sign conventions differ between phones, so both directions are tried and the one that predicts best wins.
const gyroVote = { plus: 0, minus: 0, none: 0, n: 0, use: null };
function rotH(w, dt, sign) { // rotation-only homography K R K^-1 for the turn since the last frame
  const [x, y, z] = w.map(v => v * dt * sign), th = Math.hypot(x, y, z);
  if (th < 1e-6) return M3.eye();
  const kx = x / th, ky = y / th, kz = z / th, c = Math.cos(th), s = Math.sin(th), C = 1 - c;
  const R = Float64Array.of(c + kx * kx * C, kx * ky * C - kz * s, kx * kz * C + ky * s, ky * kx * C + kz * s, c + ky * ky * C, ky * kz * C - kx * s, kz * kx * C - ky * s, kz * ky * C + kx * s, c + kz * kz * C);
  return M3.mul(M3.mul(S.Kh, R), S.Khi);
}

// ---------- three.js overlay ----------
const R3 = new THREE.WebGLRenderer({ canvas: glc, alpha: true, antialias: true });
const scene = new THREE.Scene(), cam3 = new THREE.PerspectiveCamera(); cam3.matrixAutoUpdate = false;
scene.add(new THREE.HemisphereLight('#ffffff', '#444444', 2.2)); const dl = new THREE.DirectionalLight('#fff', 1.5); dl.position.set(.3, 1, .6); scene.add(dl);
const world = new THREE.Group(); world.matrixAutoUpdate = false; world.visible = false; scene.add(world);
{ // a grid on the surface, an axis cross at the tap point and a cube standing on it
  const grid = new THREE.GridHelper(.6, 12, '#ff4f00', '#ffffff'); grid.rotation.x = Math.PI / 2; grid.material.transparent = true; grid.material.opacity = .55; world.add(grid);
  const cube = new THREE.Mesh(new THREE.BoxGeometry(.08, .08, .08), new THREE.MeshStandardMaterial({ color: '#ff4f00', roughness: .35, metalness: .1 })); cube.position.z = .04; world.add(cube);
  const ring = new THREE.Mesh(new THREE.RingGeometry(.05, .058, 48), new THREE.MeshBasicMaterial({ color: '#fff', side: THREE.DoubleSide })); ring.position.z = .001; world.add(ring);
}
function pinMesh(n) {
  const g = new THREE.Group();
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(.003, .003, .08, 8), new THREE.MeshStandardMaterial({ color: '#fff' })); stick.rotation.x = Math.PI / 2; stick.position.z = .04; g.add(stick);
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'); x.fillStyle = '#ff4f00'; x.beginPath(); x.arc(64, 64, 60, 0, 7); x.fill(); x.fillStyle = '#fff'; x.font = 'bold 64px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(n), 64, 68);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false })); sp.scale.set(.05, .05, 1); sp.position.z = .09; g.add(sp);
  return g;
}

function layout() { // cover the screen with the video; overlay canvas matches it exactly
  const vw = vid.videoWidth, vh = vid.videoHeight; if (!vw) return;
  const s = Math.max(innerWidth / vw, innerHeight / vh), w = vw * s, h = vh * s;
  wrap.style.width = w + 'px'; wrap.style.height = h + 'px';
  const dpr = Math.min(devicePixelRatio || 1, 2); R3.setPixelRatio(dpr); R3.setSize(w, h, false);
}
addEventListener('resize', layout); screen.orientation?.addEventListener?.('change', () => setTimeout(() => { layout(); setupTracker(); }, 300));

function setupTracker() {
  const vw = vid.videoWidth, vh = vid.videoHeight; if (!vw) return;
  const k = 240 / Math.min(vw, vh); S.tw = Math.round(vw * k) & ~1; S.th = Math.round(vh * k) & ~1;
  grab.width = S.tw; grab.height = S.th;
  // lens model: phone main cameras see about 64 degrees along the long side of a video frame
  const f = (Math.max(S.tw, S.th) / 2) / Math.tan(64 / 2 * Math.PI / 180);
  S.K = [f, f, S.tw / 2, S.th / 2]; S.Kh = Float64Array.of(f, 0, S.tw / 2, 0, f, S.th / 2, 0, 0, 1); S.Khi = M3.inv(S.Kh);
  S.tracker = new SurfaceTracker(S.tw, S.th); S.anchor = null; world.visible = false;
  // projection for three.js from the same lens model (near .01, far 100), in tracking pixels
  const W = S.tw, H = S.th, n = .01, F = 100;
  cam3.projectionMatrix.set(2 * f / W, 0, (W - 2 * S.K[2]) / W, 0, 0, 2 * f / H, (2 * S.K[3] - H) / H, 0, 0, 0, -(F + n) / (F - n), -2 * F * n / (F - n), 0, 0, -1, 0);
  cam3.projectionMatrixInverse.copy(cam3.projectionMatrix).invert();
  hint('Point at a table, desk or floor, then tap it');
}

function hint(t) { const h = $('hint'); h.hidden = !t; if (t && h.textContent !== t) h.textContent = t; }

// ---------- start on a tap ----------
function tapToTrack(ev) {
  if (!S.tracker) return;
  const r = wrap.getBoundingClientRect(), tx = (ev.clientX - r.left) / r.width * S.tw, ty = (ev.clientY - r.top) / r.height * S.th;
  if (S.anchor && S.tracker.active) return dropPin(ev);
  gg.drawImage(vid, 0, 0, S.tw, S.th);
  const ok = S.tracker.start(gg.getImageData(0, 0, S.tw, S.th).data, tx, ty);
  if (!ok) return hint('Not enough detail there. Try a spot with texture, like wood grain, a book or a rug.');
  // which way the surface faces: from gravity for a table or floor, otherwise assume a wall facing the camera
  const up = sens.up && (sens.up[2] > 0 ? sens.up.map(v => -v) : sens.up);
  if (up && up[2] < -0.35) S.nRef = up;
  else if (up) { const f = [0, 0, 1], d = f[0] * up[0] + f[1] * up[1] + f[2] * up[2], h = f.map((v, i) => -(v - d * up[i])), l = Math.hypot(...h); S.nRef = h.map(v => v / l); }
  else S.nRef = [0, -0.7071, -0.7071]; // no motion sensor: assume a surface seen at 45 degrees
  S.anchor = [tx, ty]; S.lastPose = null; world.visible = true;
  for (const p of S.pins) world.remove(p); S.pins = [];
  $('reset').hidden = false; $('clear').hidden = false;
  hint('Move your phone slowly. Tap the surface to drop pins.');
}
function dropPin(ev) { // ray from the camera through the tap, meeting the surface (z = 0 in surface space)
  const r = glc.getBoundingClientRect(), nx = (ev.clientX - r.left) / r.width * 2 - 1, ny = -((ev.clientY - r.top) / r.height * 2 - 1);
  const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(nx, ny), cam3);
  const inv = world.matrix.clone().invert(), o = ray.ray.origin.clone().applyMatrix4(inv), d = ray.ray.direction.clone().transformDirection(inv);
  if (Math.abs(d.z) < 1e-4) return; const t = -o.z / d.z; if (t < 0) return;
  const p = pinMesh(S.pins.length + 1); p.position.set(o.x + d.x * t, o.y + d.y * t, 0); world.add(p); S.pins.push(p);
}
$('stage').addEventListener('pointerdown', tapToTrack);
$('reset').onclick = e => { e.stopPropagation(); S.tracker?.reset(); S.anchor = null; world.visible = false; hint('Point at a table, desk or floor, then tap it'); };
$('clear').onclick = e => { e.stopPropagation(); for (const p of S.pins) world.remove(p); S.pins = []; };

// ---------- per-frame: track, then draw ----------
function onFrame(now) {
  if (S.tracker && S.anchor && S.tracker.active) {
    const dt = S.lastT ? Math.min(.1, (now - S.lastT) / 1000) : 1 / 30;
    gg.drawImage(vid, 0, 0, S.tw, S.th);
    const rgba = gg.getImageData(0, 0, S.tw, S.th).data;
    const Hb = S.tracker.H, cand = sens.on && sens.w ? { plus: rotH(sens.w, dt, 1), minus: rotH(sens.w, dt, -1) } : null;
    const r = S.tracker.update(rgba, cand && gyroVote.use ? cand[gyroVote.use] : null);
    if (cand && r.ok && Hb) { // score both gyro directions against what vision found
      const err = Hc => S.tracker._viewDist(M3.mul(Hc, Hb), r.H);
      gyroVote.plus = .9 * gyroVote.plus + .1 * err(cand.plus); gyroVote.minus = .9 * gyroVote.minus + .1 * err(cand.minus);
      gyroVote.none = .9 * gyroVote.none + .1 * S.tracker._viewDist(Hb, r.H); gyroVote.n++;
      if (gyroVote.n > 20) { const best = Math.min(gyroVote.plus, gyroVote.minus); gyroVote.use = best < gyroVote.none * .85 ? (gyroVote.plus < gyroVote.minus ? 'plus' : 'minus') : null; }
    }
    if (r.lost > 6) { world.visible = false; hint('Lost the surface. Point back at the same spot and it will be found again.'); $('q').textContent = 'Searching'; $('q').className = 'bad'; }
    else {
      if (r.src === 'found') hint('Found it again.');
      const P = surfacePose(S.tracker.H, S.K, S.nRef, S.anchor);
      let [r1, r2, r3] = P.R; const t = P.t;
      if (r3[0] * t[0] + r3[1] * t[1] + r3[2] * t[2] > 0) { r2 = r2.map(v => -v); r3 = r3.map(v => -v); } // normal toward the camera
      // vision axes -> three.js axes (flip y and z)
      world.matrix.set(r1[0], r2[0], r3[0], t[0], -r1[1], -r2[1], -r3[1], -t[1], -r1[2], -r2[2], -r3[2], -t[2], 0, 0, 0, 1);
      world.matrixWorldNeedsUpdate = true; world.visible = true;
      const st = S.tracker.stats, q = $('q');
      q.textContent = `${r.ok ? 'Locked' : 'Holding'} · ${st.inliers} pts · ${st.ms.toFixed(0)} ms${gyroVote.use ? ' · gyro' : ''}`; q.className = r.ok ? 'ok' : 'bad';
    }
  } else if (S.tracker) { $('q').textContent = 'Not tracking'; $('q').className = ''; }
  S.lastT = now;
  S.frames++; if (now - S.fpsT > 1000) { S.fps = S.frames; S.frames = 0; S.fpsT = now; }
  R3.render(scene, cam3);
  schedule();
}
function schedule() { if (vid.requestVideoFrameCallback) vid.requestVideoFrameCallback(n => onFrame(n)); else requestAnimationFrame(onFrame); }

$('go').onclick = async () => {
  $('err').textContent = '';
  try { // iPhone asks for motion access, and only on a tap
    if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) { const p = await DeviceMotionEvent.requestPermission().catch(() => 'denied'); if (p === 'granted') addEventListener('devicemotion', onMotion); }
    else addEventListener('devicemotion', onMotion);
    const st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    vid.srcObject = st; await vid.play();
    await new Promise(r => vid.videoWidth ? r() : vid.addEventListener('loadedmetadata', r, { once: true }));
    $('intro').hidden = true; layout(); setupTracker(); schedule();
  } catch (e) { $('err').textContent = 'The camera could not start: ' + (e.message || e) + '. Open this page in Safari or Chrome over https and allow the camera.'; }
};
window.vizorSpace = S;
