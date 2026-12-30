// Snap a tap to the nearest real corner (a card's corner, a table edge meeting a tile line), to sub-pixel precision.
// Finger taps land a few millimetres off; measuring from the corner itself is what makes lengths accurate.
// gray: Uint8 luminance image (w x h). Returns { x, y, score } in the same pixels, or null if there is no clear corner.
export function snapCorner(gray, w, h, x, y, radius = 14) {
  const r = Math.round(radius), x0 = Math.max(2, Math.round(x) - r - 3), y0 = Math.max(2, Math.round(y) - r - 3), x1 = Math.min(w - 3, Math.round(x) + r + 3), y1 = Math.min(h - 3, Math.round(y) + r + 3);
  const W = x1 - x0, H = y1 - y0; if (W < 8 || H < 8) return null;
  const Ixx = new Float32Array(W * H), Iyy = new Float32Array(W * H), Ixy = new Float32Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { // Sobel gradients
    const X = x0 + i, Y = y0 + j, p = k => gray[k];
    const a = Y * w + X;
    const gx = (p(a - w + 1) + 2 * p(a + 1) + p(a + w + 1)) - (p(a - w - 1) + 2 * p(a - 1) + p(a + w - 1));
    const gy = (p(a + w - 1) + 2 * p(a + w) + p(a + w + 1)) - (p(a - w - 1) + 2 * p(a - w) + p(a - w + 1));
    const o = j * W + i; Ixx[o] = gx * gx; Iyy[o] = gy * gy; Ixy[o] = gx * gy;
  }
  // Harris response over a 5x5 window, weighted toward the tap
  const R = new Float32Array(W * H); let best = -1, bi = -1, bj = -1, maxR = 0;
  for (let j = 2; j < H - 2; j++) for (let i = 2; i < W - 2; i++) {
    let a = 0, b = 0, c = 0;
    for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) { const o = (j + v) * W + i + u; a += Ixx[o]; b += Iyy[o]; c += Ixy[o]; }
    const resp = a * b - c * c - .05 * (a + b) * (a + b); R[j * W + i] = resp; if (resp > maxR) maxR = resp;
    const dx = x0 + i - x, dy = y0 + j - y, d2 = dx * dx + dy * dy; if (d2 > r * r) continue;
    const score = resp * (1 - .5 * d2 / (r * r));
    if (score > best) { best = score; bi = i; bj = j; }
  }
  if (bi < 0 || R[bj * W + bi] < 1e7) return null; // no real corner nearby: keep the tap where it was
  // sub-pixel peak: fit a parabola through the neighbours in x and y
  const at = (i, j) => R[j * W + i], c0 = at(bi, bj);
  const dx = (at(bi - 1, bj) - at(bi + 1, bj)) / (2 * (at(bi - 1, bj) - 2 * c0 + at(bi + 1, bj)) || 1);
  const dy = (at(bi, bj - 1) - at(bi, bj + 1)) / (2 * (at(bi, bj - 1) - 2 * c0 + at(bi, bj + 1)) || 1);
  return { x: x0 + bi + Math.max(-.5, Math.min(.5, dx)), y: y0 + bj + Math.max(-.5, Math.min(.5, dy)), score: c0 };
}
export function toGray(rgba, n) { const g = new Uint8Array(n); for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8; return g; }
