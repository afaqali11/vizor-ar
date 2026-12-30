// One AR engine interface for every tool, with two backends:
//  - 'xr': Android Chrome's built-in room tracking (WebXR immersive-ar: hit test, anchors). Metres, whole room.
//  - 'surface': Vizor's own surface tracker on the camera feed (iPhone Safari and everything else). One flat surface,
//    scale set by the user (a card or sheet of known size), pins stay put and the surface can be found again later.
// Tools only see: engine.space (a three.js group, y up, x/z along the floor or table), engine.hit(x, y) -> point in
// space, engine.metres (how many metres one space unit is, or null until known), engine.onFrame(fn), engine.snapshot().
import * as THREE from 'three';
import { SurfaceTracker, M3, surfacePose } from './surface-tracker.js';

export async function xrSupported() { try { return !!(navigator.xr && await navigator.xr.isSessionSupported('immersive-ar')); } catch { return false; } }

class Base {
  constructor(overlay) {
    this.overlay = overlay; this.frameFns = new Set(); this.state = 'idle'; this.metres = null; this.events = new EventTarget();
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#555555', 2.2)); const dl = new THREE.DirectionalLight('#fff', 1.4); dl.position.set(.3, 1, .5); this.scene.add(dl);
    this.camera = new THREE.PerspectiveCamera(60, 1, .01, 100);
  }
  onFrame(fn) { this.frameFns.add(fn); return () => this.frameFns.delete(fn); }
  emit(type, detail) { this.events.dispatchEvent(new CustomEvent(type, { detail })); }
  on(type, fn) { this.events.addEventListener(type, e => fn(e.detail)); }
  project(v) { const p = v.clone().applyMatrix4(this.space.matrixWorld).project(this.camera); return { x: (p.x + 1) / 2, y: (1 - p.y) / 2, front: p.z < 1 }; } // 0..1 of the view
}

// ---------------- Android: WebXR ----------------
export class XREngine extends Base {
  constructor(overlay) { super(overlay); this.kind = 'xr'; this.metres = 1; this.space = new THREE.Group(); this.scene.add(this.space); this.anchors = new Map(); }
  async start(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); this.renderer.setSize(innerWidth, innerHeight, false);
    this.renderer.xr.enabled = true; this.renderer.xr.setReferenceSpaceType('local');
    const session = await navigator.xr.requestSession('immersive-ar', { requiredFeatures: ['hit-test', 'local'], optionalFeatures: ['dom-overlay', 'anchors', 'light-estimation'], domOverlay: { root: this.overlay } });
    this.session = session;
    await this.renderer.xr.setSession(session);
    this.ref = this.renderer.xr.getReferenceSpace();
    const viewer = await session.requestReferenceSpace('viewer');
    this.hitSource = await session.requestHitTestSource({ space: viewer });
    this.reticle = new THREE.Mesh(new THREE.RingGeometry(.03, .04, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    this.reticle.matrixAutoUpdate = false; this.reticle.visible = false; this.scene.add(this.reticle);
    session.addEventListener('end', () => { this.state = 'ended'; this.emit('ended'); });
    this.state = 'searching'; this.emit('state', this.state);
    this.renderer.setAnimationLoop((t, frame) => this._frame(t, frame));
  }
  _frame(t, frame) {
    if (!frame) return;
    const hits = frame.getHitTestResults(this.hitSource);
    if (hits.length) {
      const pose = hits[0].getPose(this.ref); this.reticle.visible = true; this.reticle.matrix.fromArray(pose.transform.matrix); this.lastHit = hits[0];
      if (this.state !== 'tracking') { this.state = 'tracking'; this.emit('state', this.state); }
    } else { this.reticle.visible = false; this.lastHit = null; }
    for (const [obj, anchor] of this.anchors) { // anchors keep objects locked as Chrome refines its map of the room
      if (!frame.trackedAnchors?.has(anchor)) continue;
      const p = frame.getPose(anchor.anchorSpace, this.ref); if (p) { obj.matrix.fromArray(p.transform.matrix); obj.matrixAutoUpdate = false; }
    }
    const cam = this.renderer.xr.getCamera(); this.camera.matrixWorld.copy(cam.matrixWorld); this.camera.projectionMatrix.copy(cam.projectionMatrix); this.camera.projectionMatrixInverse.copy(cam.projectionMatrixInverse);
    for (const fn of this.frameFns) fn(t, this);
    this.renderer.render(this.scene, this.renderer.xr.getCamera());
  }
  // In XR, taps aim the centre reticle (the standard Android pattern), so x, y are ignored.
  hit() { if (!this.lastHit) return null; const m = new THREE.Matrix4().fromArray(this.lastHit.getPose(this.ref).transform.matrix); return { point: new THREE.Vector3().setFromMatrixPosition(m), up: new THREE.Vector3(0, 1, 0).transformDirection(m), result: this.lastHit }; }
  async pin(obj, hit) { // lock an object to the room with an anchor when the phone supports it
    this.space.add(obj); obj.position.copy(hit.point);
    try { const a = await hit.result.createAnchor?.(); if (a) this.anchors.set(obj, a); } catch {}
  }
  unpin(obj) { this.anchors.get(obj)?.delete?.(); this.anchors.delete(obj); obj.parent?.remove(obj); }
  stop() { this.session?.end(); }
}

// ---------------- iPhone and everything else: Vizor surface tracker ----------------
const sens = { up: null, w: null, on: false };
const angle = () => (screen.orientation?.angle ?? window.orientation ?? 0) * Math.PI / 180;
function toCam(x, y, z) { const a = angle(), c = Math.cos(a), s = Math.sin(a); return [c * x + s * y, -(-s * x + c * y), -z]; }
function onMotion(e) {
  const g = e.accelerationIncludingGravity; if (g && g.x != null) { const v = toCam(g.x, g.y, g.z), l = Math.hypot(...v); if (l > 5) sens.up = v.map(q => q / l); }
  const r = e.rotationRate; if (r && r.alpha != null) { const k = Math.PI / 180; sens.w = toCam(r.beta * k, r.gamma * k, r.alpha * k); sens.on = true; }
}
export async function askMotion() { // iPhone only shows the prompt from a tap
  try { if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) { if (await DeviceMotionEvent.requestPermission() !== 'granted') return false; } addEventListener('devicemotion', onMotion); return true; } catch { return false; }
}

export class SurfaceEngine extends Base {
  constructor(overlay) {
    super(overlay); this.kind = 'surface';
    this.surface = new THREE.Group(); this.surface.matrixAutoUpdate = false; this.surface.visible = false; this.scene.add(this.surface);
    this.space = new THREE.Group(); this.space.rotation.x = Math.PI / 2; this.surface.add(this.space); // y up from the surface
    this.camera.matrixAutoUpdate = false;
    this.grab = document.createElement('canvas'); this.gg = this.grab.getContext('2d', { willReadFrequently: true });
    this.vote = { plus: 0, minus: 0, none: 0, n: 0, use: null };
  }
  async start(canvas, video, wrap) {
    this.video = video; this.wrap = wrap; this.canvas = canvas;
    const st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    video.srcObject = st; await video.play();
    await new Promise(r => video.videoWidth ? r() : video.addEventListener('loadedmetadata', r, { once: true }));
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this._layout(); this._setup();
    this._onResize = () => { this._layout(); }; addEventListener('resize', this._onResize);
    screen.orientation?.addEventListener?.('change', () => setTimeout(() => { this._layout(); this._setup(); }, 300));
    this.state = 'searching'; this.emit('state', this.state);
    const loop = now => { if (this.state === 'ended') return; this._frame(now); this._sched(loop); };
    this._sched = f => video.requestVideoFrameCallback ? video.requestVideoFrameCallback(f) : requestAnimationFrame(f);
    this._sched(loop);
  }
  _layout() {
    const vw = this.video.videoWidth, vh = this.video.videoHeight, s = Math.max(innerWidth / vw, innerHeight / vh);
    this.wrap.style.width = vw * s + 'px'; this.wrap.style.height = vh * s + 'px';
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); this.renderer.setSize(vw * s, vh * s, false);
  }
  _setup() {
    const vw = this.video.videoWidth, vh = this.video.videoHeight, k = 240 / Math.min(vw, vh);
    this.tw = Math.round(vw * k) & ~1; this.th = Math.round(vh * k) & ~1; this.grab.width = this.tw; this.grab.height = this.th;
    const f = (Math.max(this.tw, this.th) / 2) / Math.tan(32 * Math.PI / 180); // phone main camera: about 64 degrees along the long side
    this.K = [f, f, this.tw / 2, this.th / 2]; this.Kh = Float64Array.of(f, 0, this.tw / 2, 0, f, this.th / 2, 0, 0, 1); this.Khi = M3.inv(this.Kh);
    this.tracker = new SurfaceTracker(this.tw, this.th);
    const W = this.tw, H = this.th, n = .01, F = 100;
    this.camera.projectionMatrix.set(2 * f / W, 0, 0, 0, 0, 2 * f / H, 0, 0, 0, 0, -(F + n) / (F - n), -2 * F * n / (F - n), 0, 0, -1, 0);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.anchor = null; this.surface.visible = false;
  }
  _pixels() { this.gg.drawImage(this.video, 0, 0, this.tw, this.th); return this.gg.getImageData(0, 0, this.tw, this.th).data; }
  // Start on the surface at view position (u, v in 0..1). Returns false if there is too little texture there.
  begin(u, v) {
    const tx = u * this.tw, ty = v * this.th;
    if (!this.tracker.start(this._pixels(), tx, ty)) return false;
    const up = sens.up && (sens.up[2] > 0 ? sens.up.map(q => -q) : sens.up);
    if (up && up[2] < -0.35) { this.nRef = up; this.facing = 'flat'; } // table or floor, from gravity
    else if (up) { const d = up[2], h = [0, 0, 1].map((q, i) => -(q - d * up[i])), l = Math.hypot(...h); this.nRef = h.map(q => q / l); this.facing = 'wall'; }
    else { this.nRef = [0, -0.7071, -0.7071]; this.facing = 'guess'; }
    this.anchor = [tx, ty]; this.surface.visible = true; this.state = 'tracking'; this.emit('state', this.state);
    return true;
  }
  _rot(dt, sign) {
    const [x, y, z] = sens.w.map(q => q * dt * sign), th = Math.hypot(x, y, z); if (th < 1e-6) return M3.eye();
    const kx = x / th, ky = y / th, kz = z / th, c = Math.cos(th), s = Math.sin(th), C = 1 - c;
    return M3.mul(M3.mul(this.Kh, Float64Array.of(c + kx * kx * C, kx * ky * C - kz * s, kx * kz * C + ky * s, ky * kx * C + kz * s, c + ky * ky * C, ky * kz * C - kx * s, kz * kx * C - ky * s, kz * ky * C + kx * s, c + kz * kz * C)), this.Khi);
  }
  _frame(now) {
    const dt = this.lastT ? Math.min(.1, (now - this.lastT) / 1000) : 1 / 30; this.lastT = now;
    if (this.anchor && this.tracker.active) {
      const Hb = this.tracker.H, cand = sens.on && sens.w ? { plus: this._rot(dt, 1), minus: this._rot(dt, -1) } : null;
      const r = this.tracker.update(this._pixels(), cand && this.vote.use ? cand[this.vote.use] : null);
      if (cand && r.ok && Hb) { // phones differ in gyro sign conventions: keep whichever direction predicts best
        const V = this.vote, e = Hc => this.tracker._viewDist(M3.mul(Hc, Hb), r.H);
        V.plus = .9 * V.plus + .1 * e(cand.plus); V.minus = .9 * V.minus + .1 * e(cand.minus); V.none = .9 * V.none + .1 * this.tracker._viewDist(Hb, r.H);
        if (++V.n > 20) { const b = Math.min(V.plus, V.minus); V.use = b < V.none * .85 ? (V.plus < V.minus ? 'plus' : 'minus') : null; }
      }
      const showing = r.lost <= 6;
      if (showing) {
        const P = surfacePose(this.tracker.H, this.K, this.nRef, this.anchor);
        let [r1, r2, r3] = P.R; const t = P.t;
        if (r3[0] * t[0] + r3[1] * t[1] + r3[2] * t[2] > 0) { r2 = r2.map(q => -q); r3 = r3.map(q => -q); }
        this.surface.matrix.set(r1[0], r2[0], r3[0], t[0], -r1[1], -r2[1], -r3[1], -t[1], -r1[2], -r2[2], -r3[2], -t[2], 0, 0, 0, 1);
        this.surface.matrixWorldNeedsUpdate = true;
      }
      const st = showing ? (r.src === 'found' && this.state === 'lost' ? 'found' : 'tracking') : 'lost'; // only announce finding it after it was really lost
      if (st !== this.state) { this.state = st === 'found' ? 'tracking' : st; this.emit('state', st); }
      this.surface.visible = showing; this.quality = { pts: r.inliers, ms: this.tracker.stats.ms, gyro: !!this.vote.use };
      // slower phones: track fewer points so the camera view stays smooth
      this.msAvg = this.msAvg == null ? this.tracker.stats.ms : .92 * this.msAvg + .08 * this.tracker.stats.ms;
      if (this.msAvg > 28 && !this.lite) { this.lite = true; Object.assign(this.tracker.o, { maxPts: 100, minPts: 50 }); }
    }
    this.scene.updateMatrixWorld();
    for (const fn of this.frameFns) fn(now, this);
    this.renderer.render(this.scene, this.camera);
  }
  hit(u, v) { // ray through the view point meeting the surface (y = 0 in space)
    if (!this.surface.visible) return null;
    const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(u * 2 - 1, -(v * 2 - 1)), this.camera);
    const inv = this.space.matrixWorld.clone().invert(), o = ray.ray.origin.clone().applyMatrix4(inv), d = ray.ray.direction.clone().transformDirection(inv);
    if (Math.abs(d.y) < 1e-4) return null; const t = -o.y / d.y; if (t < 0) return null;
    return { point: new THREE.Vector3(o.x + d.x * t, 0, o.z + d.z * t), up: new THREE.Vector3(0, 1, 0) };
  }
  pin(obj, hit) { this.space.add(obj); obj.position.copy(hit.point); }
  unpin(obj) { obj.parent?.remove(obj); }
  stop() { this.state = 'ended'; this.video?.srcObject?.getTracks().forEach(t => t.stop()); removeEventListener('resize', this._onResize); }
  // ----- save a spot so it can be found again later: keyframes, features and the pinned items, in surface units -----
  exportSpot() {
    const T = this.tracker; if (!T.kfs.length) return null;
    const kfs = T.kfs.filter(k => k.orb).slice(0, 4).map(k => ({ Hrk: Array.from(k.Hrk), gray: k.pyr.data[0].data.slice(), pts: k.orb.pts, desc: k.orb.desc }));
    return { v: 1, w: this.tw, h: this.th, K: this.K, nRef: this.nRef, anchor: this.anchor, facing: this.facing, ref: T.ref.map(p => [p.rx, p.ry]), kfs };
  }
  // Look for a saved spot in the live view; resolves true once found. The pinned items reappear where they were.
  async findSpot(spot, onTry) {
    if (spot.w !== this.tw || spot.h !== this.th) return false; // camera size changed (for example, the phone was rotated)
    const T = this.tracker; T.reset(); T.ref = spot.ref.map(([rx, ry]) => ({ rx, ry, cx: rx, cy: ry, ok: false })); T.anchor = spot.anchor;
    T.kfs = spot.kfs.map(k => { const pyr = new window.jsfeat.pyramid_t(T.o.levels); pyr.allocate(T.w, T.h, window.jsfeat.U8_t | window.jsfeat.C1_t); pyr.data[0].data.set(k.gray); pyr.build(pyr.data[0], true); return { pyr, Hrk: Float64Array.from(k.Hrk), orb: { pts: k.pts, desc: k.desc }, pts: [] }; });
    for (const kf of T.kfs) for (const p of T.ref) { const [x, y] = M3.apply(kf.Hrk, p.rx, p.ry); if (x > 4 && y > 4 && x < T.w - 4 && y < T.h - 4) kf.pts.push({ p, x, y }); }
    T.kf = T.kfs[0]; this.nRef = spot.nRef; this.facing = spot.facing; this.anchor = spot.anchor;
    for (let i = 0; i < 600 && this.state !== 'ended'; i++) { // about 20 seconds of looking
      await new Promise(r => requestAnimationFrame(r));
      T._toGray(this._pixels()); T._buildCur(); T.prev.data[0].data.set(T.cur.data[0].data); T.prev.build(T.prev.data[0], true);
      onTry?.(i);
      if (i % 2 === 0 && T._relocalize()) { T.active = true; T.Hprev2 = T.H; this.surface.visible = true; this.state = 'tracking'; this.emit('state', 'found'); return true; }
    }
    return false;
  }
}
