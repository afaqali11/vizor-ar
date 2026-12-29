// Recolour: tap a wall, sofa, car or shirt to try a new colour on it. The light and shadows stay,
// only the colour changes. A tap freezes the frame, so selection runs once (fast enough for phones).
import { segmentAt } from '../vision.js';
import { MaskCanvas, hexRgb } from '../util.js';

const PAINTS = ['#2f6e8f', '#a3b18a', '#d8c3a5', '#c96f3b', '#5b4b8a', '#e9e4d8', '#1f2a44', '#b23a48'];
const small = document.createElement('canvas'), sg = small.getContext('2d', { willReadFrequently: true });
let regions = [], still = null;
const frozen = document.createElement('canvas'), fg = frozen.getContext('2d');

export default {
  id: 'paint', name: 'Recolour', tag: 'Home', facing: 'environment', switchCamera: true,
  desc: 'Tap a wall, sofa, car or shirt to see it in a new colour, with the real light and shadows kept.',
  icon: '<path d="M4 15l7-7 5 5-7 7H4z"/><path d="M14 6l2-2 4 4-2 2M17 21c1.5 0 2.5-1 2.5-2.3 0-1.5-2.5-3.7-2.5-3.7s-2.5 2.2-2.5 3.7c0 1.3 1 2.3 2.5 2.3z"/>',
  options: [{ id: 'undo', label: 'Undo', action: 1 }, { id: 'clear', label: 'Clear', action: 1 }, { id: 'compare', label: 'Show original' }],
  initial: () => ({ color: PAINTS[0], compare: false }),
  isOn: (st, id) => id === 'compare' && st.compare,
  onOption(st, id) { if (id === 'undo') regions.pop(); if (id === 'clear') { regions = []; still = null; } if (id === 'compare') st.compare = !st.compare; },
  swatches: st => ({ list: PAINTS, value: st.color }),
  onSwatch(st, c) { st.color = c; const r = regions.at(-1); if (r) r.color = c; },
  needs: () => ['touch'],
  reset() { regions = []; still = null; },
  onTap(app, x, y) {
    const v = app.view; if (!v.s || y > app.H - 230 * app.u || y < 70 * app.u) return;
    const nx = ((v.mirror ? v.W - x : x) - v.ox) / v.s / v.sw, ny = (y - v.oy) / v.s / v.sh;
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return;
    if (regions.length >= 4) regions.shift();
    const fresh = !still;
    if (fresh) { // freeze the current frame at full size for display, and a 512 px copy for selection
      frozen.width = v.sw; frozen.height = v.sh; fg.drawImage(app.src, 0, 0, v.sw, v.sh);
      const w = 512, h = Math.round(512 * v.sh / v.sw); small.width = w; small.height = h; sg.drawImage(frozen, 0, 0, w, h);
      still = { sw: v.sw, sh: v.sh };
    }
    const seg = segmentAt(small, nx, ny, fresh);
    if (!seg) return app.hint('Could not select that. Try tapping again.', true);
    if (regions.length >= 6) regions.shift();
    regions.push({ color: app.state.paint.color, seg, mask: new MaskCanvas() });
  },
  drawBase(app) {
    if (!still) return false;
    const v = app.view; v.set(app.W, app.H, still.sw, still.sh, v.mirror, app.isPhoto());
    v.apply(app.ctx); app.ctx.drawImage(frozen, 0, 0, still.sw, still.sh); app.ctx.setTransform(1, 0, 0, 1, 0, 0);
    return true;
  },
  frame(app, st) {
    const { ctx, view } = app;
    if (!st.compare) for (const r of regions) {
      if (!r.seg) continue;
      const c = r.mask.paint(r.seg, [0], hexRgb(r.color), 1.1);
      view.apply(ctx); ctx.imageSmoothingEnabled = true;
      ctx.globalCompositeOperation = 'color'; ctx.globalAlpha = .9; ctx.drawImage(c, 0, 0, view.sw, view.sh);
      ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = .25; ctx.drawImage(c, 0, 0, view.sw, view.sh);
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    }
    app.hint(regions.length ? (st.compare ? 'Showing the original' : (app.isPhoto() ? 'Tap more areas, or Clear to start over' : 'Tap more areas, or Clear to go back to live')) : (app.isPhoto() ? 'Tap a wall, sofa or anything to recolour it' : 'Hold steady and tap a wall, sofa or anything to recolour it'));
    return regions.length > 0;
  },
};
