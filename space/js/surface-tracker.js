// Vizor surface tracker: keeps things pinned to a flat surface (table, floor, wall, page) as the phone moves.
// Runs in any browser with no special API. Method:
//  1. Corner features on the surface, tracked frame to frame with pyramidal Lucas-Kanade optical flow,
//     starting from a predicted position (gyro rotation when available, otherwise constant velocity).
//  2. Every frame the points are re-matched against a stored keyframe image, so error does not build up
//     the way pure frame-to-frame tracking does. New keyframes are added as the view changes.
//  3. RANSAC + least-squares homography from the surface's reference view to the current view,
//     then the surface's 3D pose from that homography, the camera lens model and gravity.
import '../vendor/jsfeat.js';
const J = window.jsfeat;

// ---------- small 3x3 matrix helpers (row-major arrays of 9) ----------
export const M3 = {
  mul(a, b) { const o = new Float64Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]; return o; },
  inv(m) {
    const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-12) return null;
    const k = 1 / det;
    return Float64Array.of(A * k, -(b * i - c * h) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, -(a * f - c * d) * k, C * k, -(a * h - b * g) * k, (a * e - b * d) * k);
  },
  apply(m, x, y) { const w = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w]; },
  norm(m) { const k = 1 / m[8]; return m.map(v => v * k); },
  eye() { return Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1); },
};

// ---------- ORB features, used to find the surface again after it was lost ----------
const POP = new Uint8Array(256); for (let i = 0; i < 256; i++) POP[i] = (i & 1) + POP[i >> 1];
function icAngle(img, w, x, y) { // intensity-centroid orientation of a 31 px patch
  let m01 = 0, m10 = 0; const r = 15;
  for (let v = -r; v <= r; v++) { const row = (y + v) * w; const span = Math.floor(Math.sqrt(r * r - v * v)); for (let u = -span; u <= span; u++) { const val = img[row + x + u]; m10 += u * val; m01 += v * val; } }
  return Math.atan2(m01, m10);
}
function hamming(a, ai, b, bi) { let d = 0; for (let k = 0; k < 32; k++) d += POP[a[ai + k] ^ b[bi + k]]; return d; }

export class SurfaceTracker {
  // w,h: tracking resolution (about 320-360 px wide is the sweet spot for speed vs accuracy)
  constructor(w, h, opts = {}) {
    this.w = w; this.h = h;
    this.o = Object.assign({ maxPts: 160, minPts: 70, win: 15, levels: 3, fast: 14, fbMax: 0.8, ransacPx: 1.5, kfLimit: 10 }, opts);
    this.gray = new J.matrix_t(w, h, J.U8_t | J.C1_t);
    this.cur = new J.pyramid_t(this.o.levels); this.cur.allocate(w, h, J.U8_t | J.C1_t);
    this.prev = new J.pyramid_t(this.o.levels); this.prev.allocate(w, h, J.U8_t | J.C1_t);
    this.corners = []; for (let i = 0; i < w * h; i++) this.corners.push(new J.keypoint_t(0, 0, 0, 0));
    const N = 2048;
    this.a = new Float32Array(N * 2); this.b = new Float32Array(N * 2); this.c = new Float32Array(N * 2); this.st = new Uint8Array(N); this.st2 = new Uint8Array(N);
    this.model = new J.matrix_t(3, 3, J.F32_t | J.C1_t);
    this.kernel = new J.motion_model.homography2d();
    this.params = new J.ransac_params_t(4, this.o.ransacPx, 0.5, 0.995);
    this.paramsLoose = new J.ransac_params_t(4, 3, 0.5, 0.995);
    this.blur = new J.matrix_t(w, h, J.U8_t | J.C1_t); this.desc = new J.matrix_t(32, 500, J.U8_t | J.C1_t);
    this.reset();
  }
  reset() { this.active = false; this.ref = []; this.kfs = []; this.H = null; this.Hprev = null; this.Hprev2 = null; this.lost = 0; this.stats = {}; }

  _toGray(rgba) { // rgba: Uint8ClampedArray of w*h*4
    const g = this.gray.data, n = this.w * this.h;
    for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  _buildCur() { // swap pyramids, build the current one from this.gray
    const t = this.prev; this.prev = this.cur; this.cur = t;
    this.cur.data[0].data.set(this.gray.data);
    this.cur.build(this.cur.data[0], true);
  }
  _detect(mask) { // FAST corners spread on a grid, strongest per cell; mask(x,y) -> false to skip
    J.fast_corners.set_threshold(this.o.fast);
    const n = J.fast_corners.detect(this.cur.data[0], this.corners, 8);
    const gx = 10, gy = Math.max(6, Math.round(10 * this.h / this.w)), best = new Map();
    for (let i = 0; i < n; i++) {
      const k = this.corners[i]; if (mask && !mask(k.x, k.y)) continue;
      const cell = ((k.y * gy / this.h) | 0) * gx + ((k.x * gx / this.w) | 0), cur = best.get(cell);
      if (!cur || k.score > cur.score) best.set(cell, { x: k.x, y: k.y, score: k.score });
    }
    return [...best.values()].sort((p, q) => q.score - p.score);
  }
  _homography(from, to, n) { // RANSAC, then least squares on the inliers. from/to: arrays of {x,y}
    if (n < 8) return null;
    const mask = new J.matrix_t(n, 1, J.U8_t | J.C1_t);
    if (!J.motion_estimator.ransac(this.params, this.kernel, from, to, n, this.model, mask, 400)) return null;
    const fi = [], ti = [];
    for (let i = 0; i < n; i++) if (mask.data[i]) { fi.push(from[i]); ti.push(to[i]); }
    if (fi.length < 8) return null;
    this.kernel.run(fi, ti, this.model, fi.length); // refit on all inliers
    const H = M3.norm(Float64Array.from(this.model.data));
    // keep only points that agree with the final model
    const inl = new Uint8Array(n); let cnt = 0;
    for (let i = 0; i < n; i++) { const [x, y] = M3.apply(H, from[i].x, from[i].y), d = Math.hypot(x - to[i].x, y - to[i].y); if (d < this.o.ransacPx * 1.5) { inl[i] = 1; cnt++; } }
    return { H, inl, cnt };
  }
  _orb(maxN = 300) { // ORB keypoints + 32-byte descriptors of the current image
    J.imgproc.gaussian_blur(this.cur.data[0], this.blur, 5, 2);
    J.fast_corners.set_threshold(Math.max(8, this.o.fast - 4));
    const n = J.fast_corners.detect(this.cur.data[0], this.corners, 20);
    const list = []; for (let i = 0; i < n; i++) list.push(this.corners[i]);
    list.sort((p, q) => q.score - p.score);
    const kps = list.slice(0, maxN).map(k => { const c = new J.keypoint_t(k.x, k.y, k.score, 0, 0); c.angle = icAngle(this.blur.data, this.w, k.x, k.y); return c; });
    J.orb.describe(this.blur, kps, kps.length, this.desc);
    return { pts: kps.map(k => [k.x, k.y]), desc: Uint8Array.from(this.desc.data.subarray(0, kps.length * 32)) };
  }
  // Find the surface again: match ORB features of this frame against stored keyframes, then refit the homography.
  _relocalize() {
    const cur = this._orb(400), n = cur.pts.length; if (n < 30) return false;
    let best = null;
    for (const kf of this.kfs.slice().reverse()) {
      if (!kf.orb) continue;
      const from = [], to = [], m = kf.orb.pts.length;
      for (let i = 0; i < n; i++) {
        let d1 = 999, d2 = 999, j1 = -1;
        for (let j = 0; j < m; j++) { const d = hamming(cur.desc, i * 32, kf.orb.desc, j * 32); if (d < d1) { d2 = d1; d1 = d; j1 = j; } else if (d < d2) d2 = d; }
        if (j1 >= 0 && d1 < 64 && d1 < .8 * d2) { from.push({ x: kf.orb.pts[j1][0], y: kf.orb.pts[j1][1] }); to.push({ x: cur.pts[i][0], y: cur.pts[i][1] }); }
      }
      if (from.length < 15) continue;
      const mask = new J.matrix_t(from.length, 1, J.U8_t | J.C1_t);
      if (!J.motion_estimator.ransac(this.paramsLoose, this.kernel, from, to, from.length, this.model, mask, 800)) continue;
      let cnt = 0; for (let i = 0; i < from.length; i++) cnt += mask.data[i];
      if (cnt >= 14 && (!best || cnt > best.cnt)) best = { cnt, Hkc: M3.norm(Float64Array.from(this.model.data)), kf };
      if (best && best.cnt > 40) break;
    }
    if (!best) return false;
    const H = M3.norm(M3.mul(best.Hkc, best.kf.Hrk));
    if (!this._sane(H)) return false;
    this.H = H; this.Hprev2 = H;
    for (const p of this.ref) { const [x, y] = M3.apply(H, p.rx, p.ry); p.cx = x; p.cy = y; p.ok = this._inView(H, p); }
    this.lost = 0; this.found = (this.found || 0) + 1;
    return true;
  }
  _addKeyframe() { // the current image becomes a keyframe; points keep their reference-view coordinates
    const kf = { pyr: new J.pyramid_t(this.o.levels), Hrk: Float64Array.from(this.H), pts: [] };
    kf.pyr.allocate(this.w, this.h, J.U8_t | J.C1_t);
    for (let l = 0; l < this.o.levels; l++) kf.pyr.data[l].data.set(this.cur.data[l].data);
    for (const p of this.ref) if (p.ok) kf.pts.push({ p, x: p.cx, y: p.cy });
    // top up with new corners away from existing points
    if (kf.pts.length < this.o.maxPts) {
      const Hi = M3.inv(this.H), taken = kf.pts.map(q => [q.x, q.y]);
      for (const c of this._detect((x, y) => taken.every(([a, b]) => (a - x) ** 2 + (b - y) ** 2 > 64))) {
        if (kf.pts.length >= this.o.maxPts) break;
        const [rx, ry] = M3.apply(Hi, c.x, c.y), p = { rx, ry, cx: c.x, cy: c.y, ok: true };
        this.ref.push(p); kf.pts.push({ p, x: c.x, y: c.y }); taken.push([c.x, c.y]);
      }
    }
    kf.orb = this.o.noReloc ? null : this._orb(300);
    this.kfs.push(kf);
    if (this.kfs.length > this.o.kfLimit) this.kfs.splice(1, 1); // always keep the first keyframe
    this.kf = kf;
  }
  // Start on the surface under the tap (tx,ty in tracking pixels). region: radius in px around it to collect corners.
  start(rgba, tx = this.w / 2, ty = this.h / 2) {
    this.reset(); this._toGray(rgba); this._buildCur();
    const r = Math.max(this.w, this.h) * .45;
    const pts = this._detect((x, y) => (x - tx) ** 2 + (y - ty) ** 2 < r * r).slice(0, this.o.maxPts);
    if (pts.length < 20) return false;
    this.H = M3.eye(); this.Hprev = M3.eye(); this.Hprev2 = M3.eye();
    this.ref = pts.map(c => ({ rx: c.x, ry: c.y, cx: c.x, cy: c.y, ok: true }));
    this.kfs = []; this._addKeyframe();
    this.anchor = [tx, ty]; this.active = true; this.lost = 0;
    return true;
  }
  // rgba: current frame at tracking resolution. Hrot: optional rotation-only homography from the previous frame
  // to this one (K R K^-1 from the gyro). Returns { ok, H (reference view -> this view), inliers, quality }.
  update(rgba, Hrot = null) {
    if (!this.active) return { ok: false };
    const t0 = performance.now();
    this._toGray(rgba); this._buildCur();
    // 1. predict
    let Hpred;
    if (Hrot) Hpred = M3.norm(M3.mul(Hrot, this.H));
    else { const Hi = M3.inv(this.Hprev2); Hpred = Hi ? M3.norm(M3.mul(M3.mul(this.H, Hi), this.H)) : this.H; } // constant velocity
    // 2. frame-to-frame optical flow for points seen last frame
    const live = this.ref.filter(p => p.ok);
    let n = live.length;
    const { a, b, c, st, st2 } = this;
    for (let i = 0; i < n; i++) { const p = live[i]; a[2 * i] = p.cx; a[2 * i + 1] = p.cy; const [x, y] = M3.apply(Hpred, p.rx, p.ry); b[2 * i] = x; b[2 * i + 1] = y; }
    J.optical_flow_lk.track(this.prev, this.cur, a, b, n, this.o.win, 30, st, 0.01, 0.0001, true);
    for (let i = 0; i < n; i++) { c[2 * i] = a[2 * i]; c[2 * i + 1] = a[2 * i + 1]; }
    J.optical_flow_lk.track(this.cur, this.prev, b, c, n, this.o.win, 30, st2, 0.01, 0.0001, true); // forward-backward check
    let from = [], to = [], idx = [];
    for (let i = 0; i < n; i++) if (st[i] && st2[i] && Math.hypot(c[2 * i] - a[2 * i], c[2 * i + 1] - a[2 * i + 1]) < this.o.fbMax) { from.push({ x: live[i].rx, y: live[i].ry }); to.push({ x: b[2 * i], y: b[2 * i + 1] }); idx.push(i); }
    let fit = this._homography(from, to, from.length), Hf = fit ? fit.H : Hpred;
    // 3. re-match against the closest keyframe, starting from the frame-to-frame estimate (removes drift)
    const kf = this._closestKeyframe(Hf);
    const kp = this.o.noKF ? [] : kf.pts.filter(q => this._inView(Hf, q.p));
    const m = kp.length;
    const Hkc = M3.mul(Hf, M3.inv(kf.Hrk));
    for (let i = 0; i < m; i++) { const q = kp[i]; a[2 * i] = q.x; a[2 * i + 1] = q.y; const [x, y] = M3.apply(Hf, q.p.rx, q.p.ry); b[2 * i] = x; b[2 * i + 1] = y; }
    J.optical_flow_lk.track(kf.pyr, this.cur, a, b, m, this.o.win + 6, 30, st, 0.01, 0.0001, true);
    for (let i = 0; i < m; i++) { c[2 * i] = a[2 * i]; c[2 * i + 1] = a[2 * i + 1]; }
    J.optical_flow_lk.track(this.cur, kf.pyr, b, c, m, this.o.win + 6, 30, st2, 0.01, 0.0001, true);
    const f2 = [], t2 = [], k2 = [];
    for (let i = 0; i < m; i++) if (st[i] && st2[i] && Math.hypot(c[2 * i] - a[2 * i], c[2 * i + 1] - a[2 * i + 1]) < this.o.fbMax * 1.25) { f2.push({ x: kp[i].p.rx, y: kp[i].p.ry }); t2.push({ x: b[2 * i], y: b[2 * i + 1] }); k2.push(kp[i].p); }
    const fit2 = this._homography(f2, t2, f2.length);
    let H, inliers, src;
    if (fit2 && fit2.cnt >= 16 && fit2.cnt >= .45 * f2.length) {
      H = fit2.H; inliers = fit2.cnt; src = 'keyframe';
      for (const p of this.ref) p.ok = false;
      k2.forEach((p, i) => { if (fit2.inl[i]) { p.cx = t2[i].x; p.cy = t2[i].y; p.ok = true; } });
    } else if (fit && fit.cnt >= 12) {
      H = fit.H; inliers = fit.cnt; src = 'flow';
      for (const p of this.ref) p.ok = false;
      idx.forEach((i, k) => { if (fit.inl[k]) { const p = live[i]; p.cx = to[k].x; p.cy = to[k].y; p.ok = true; } });
    } else { // lost this frame: coast on the prediction, give up after a while
      this.lost++; H = Hpred; inliers = 0; src = 'predict';
      for (const p of this.ref) if (p.ok) { const [x, y] = M3.apply(H, p.rx, p.ry); p.cx = x; p.cy = y; }
      if (!this.o.noReloc && (this.lost <= 3 || this.lost % 3 === 0) && this._relocalize()) { H = this.H; src = 'found'; inliers = 1; }
      else if (this.lost > 8) H = this.H; // stop coasting; wait to find the surface again
    }
    if (inliers) this.lost = 0;
    if (!this._sane(H)) { H = this.H; src = 'rejected'; }
    if (src !== 'found') { this.Hprev2 = this.H; this.H = H; }
    // 4. new keyframe when the view has moved on and tracking is healthy, or points are running low
    const live2 = this.ref.reduce((s, p) => s + (p.ok && this._inView(H, p) ? 1 : 0), 0);
    if (!this.o.noKF && src === 'keyframe' && (this._viewDist(kf.Hrk, H) > .18 || live2 < this.o.minPts)) this._addKeyframe();
    else if (this.o.noKF && live2 < this.o.minPts && src === 'flow') this._addKeyframe(); // flow-only baseline still tops up points
    this.stats = { ms: performance.now() - t0, inliers, src, live: live2, kfs: this.kfs.length };
    return { ok: this.active && src !== 'predict' && src !== 'rejected', H: this.H, inliers, src, lost: this.lost };
  }
  _inView(H, p) { const [x, y] = M3.apply(H, p.rx, p.ry); return x > 10 && y > 10 && x < this.w - 10 && y < this.h - 10; }
  // how different two views of the surface are: mean corner displacement of the reference frame, as a share of width
  _viewDist(Ha, Hb) {
    let s = 0; for (const [x, y] of [[0, 0], [this.w, 0], [0, this.h], [this.w, this.h], [this.w / 2, this.h / 2]]) { const p = M3.apply(Ha, x, y), q = M3.apply(Hb, x, y); s += Math.hypot(p[0] - q[0], p[1] - q[1]); }
    return s / 5 / this.w;
  }
  _closestKeyframe(H) { let best = this.kfs[0], d = 1e9; for (const k of this.kfs) { const e = this._viewDist(k.Hrk, H); if (e < d) { d = e; best = k; } } return best; }
  _sane(H) { // reject wild jumps (flipped or collapsed surfaces)
    const [ax, ay] = this.anchor, p = M3.apply(H, ax, ay); if (!isFinite(p[0]) || !isFinite(p[1])) return false;
    const det = H[0] * H[4] - H[1] * H[3]; return det > 0.02 && det < 50;
  }
}

// ---------- surface pose: homography + lens model + gravity -> 3D pose of the surface in the camera ----------
// K: [fx, fy, cx, cy] at tracking resolution. normalRef: unit surface normal in the reference camera's frame
// (from gravity for a table or floor). anchor: tracking pixel where the user tapped in the reference view.
// Returns a 4x4 column-major matrix (camera <- surface) in units of the reference camera's distance to the surface,
// with the surface's +Z along its normal, ready for three.js (after flipping to its y-up, z-back camera).
export function surfacePose(H, K, normalRef, anchor) {
  const [fx, fy, cx, cy] = K;
  const ray = (u, v) => { const r = [(u - cx) / fx, (v - cy) / fy, 1], l = Math.hypot(...r); return r.map(x => x / l); };
  const n = normalRef, r0 = ray(anchor[0], anchor[1]);
  // surface origin: where the tap ray meets the surface, at unit distance from the camera along the ray
  const X0 = r0;
  // in-surface axes: x = camera right projected onto the surface, y = n × x
  let ex = [1, 0, 0]; const dn = ex[0] * n[0] + ex[1] * n[1] + ex[2] * n[2]; ex = ex.map((v, i) => v - dn * n[i]); { const l = Math.hypot(...ex); ex = ex.map(v => v / l); }
  const ey = [n[1] * ex[2] - n[2] * ex[1], n[2] * ex[0] - n[0] * ex[2], n[0] * ex[1] - n[1] * ex[0]];
  // homography surface -> reference image: K [ex ey X0]
  const Kr = Float64Array.of(fx, 0, cx, 0, fy, cy, 0, 0, 1);
  const G0 = M3.mul(Kr, Float64Array.of(ex[0], ey[0], X0[0], ex[1], ey[1], X0[1], ex[2], ey[2], X0[2]));
  const G = M3.mul(M3.mul(M3.inv(Kr), H), G0); // = s [r1 r2 t] in the current camera
  let r1 = [G[0], G[3], G[6]], r2 = [G[1], G[4], G[7]], t = [G[2], G[5], G[8]];
  const s = 2 / (Math.hypot(...r1) + Math.hypot(...r2)); r1 = r1.map(v => v * s); r2 = r2.map(v => v * s); t = t.map(v => v * s);
  if (t[2] < 0) { r1 = r1.map(v => -v); r2 = r2.map(v => -v); t = t.map(v => -v); }
  // re-orthonormalise (polar decomposition via Gram-Schmidt on the mean)
  const l1 = Math.hypot(...r1); r1 = r1.map(v => v / l1);
  const d12 = r1[0] * r2[0] + r1[1] * r2[1] + r1[2] * r2[2]; r2 = r2.map((v, i) => v - d12 * r1[i]); const l2 = Math.hypot(...r2); r2 = r2.map(v => v / l2);
  const r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
  return { R: [r1, r2, r3], t };
}
