// Try-On: 3D glasses and crown pinned to the head, plus lip, hair and outfit colour
// using per-pixel segmentation (hair, face skin, body skin, clothes).
import { LandmarkFilter, MaskCanvas, hexRgb, path } from '../util.js';
import { FACE } from '../face3d.js';

const filt = new LandmarkFilter(1.5, 40);
const hairMask = new MaskCanvas(), clothMask = new MaskCanvas();
const SW = {
  lips: ['#b3123b', '#d8475f', '#8c2a4a', '#e07a6a', '#5a1a2e', '#c0392b'],
  hair: ['#d4a017', '#b5332a', '#3b6fd6', '#8e44ad', '#f0e6d2', '#1f8a70'],
  outfit: ['#ff4f00', '#1d4ed8', '#16a34a', '#111111', '#f5f5f5', '#a21caf'],
};
const WEAR = ['round', 'shades', 'crown'];

export default {
  id: 'tryon', name: 'Try-On', tag: 'Style', facing: 'user',
  desc: 'Glasses, a crown, lipstick, hair colour and outfit colour, tracked live on you.',
  icon: '<circle cx="7" cy="13" r="3.5"/><circle cx="17" cy="13" r="3.5"/><path d="M10.5 13h3M3.5 13L2 9M20.5 13L22 9"/>',
  options: [{ id: 'round', label: 'Round glasses' }, { id: 'shades', label: 'Shades' }, { id: 'crown', label: 'Crown' }, { id: 'lips', label: 'Lipstick' }, { id: 'hair', label: 'Hair colour' }, { id: 'outfit', label: 'Outfit colour' }],
  initial: () => ({ on: new Set(['round']), edit: 'lips', col: { lips: SW.lips[0], hair: SW.hair[0], outfit: SW.outfit[0] } }),
  isOn: (st, id) => st.on.has(id),
  onOption(st, id) {
    if (st.on.has(id)) st.on.delete(id);
    else { if (id === 'round' || id === 'shades') st.on.delete(id === 'round' ? 'shades' : 'round'); st.on.add(id); }
    if (SW[id] && st.on.has(id)) st.edit = id;
  },
  swatches(st) { const k = [st.edit, 'lips', 'hair', 'outfit'].find(x => st.on.has(x)); return k ? { list: SW[k], value: st.col[k], key: k } : null; },
  onSwatch(st, c) { const k = this.swatches(st)?.key; if (k) st.col[k] = c; },
  needs: st => st.on.has('hair') || st.on.has('outfit') ? ['face', 'seg'] : ['face'],
  reset() { filt.reset(); },
  frame(app, st, t) {
    const { ctx, view } = app, seg = app.res.seg;
    // Colour layers use the 'color' blend: the new hue and saturation over the original light and shade.
    for (const [k, cats, m] of [['hair', [1], hairMask], ['outfit', [4], clothMask]]) {
      if (!st.on.has(k) || !seg) continue;
      const c = m.paint(seg, cats, hexRgb(st.col[k]), 1.15);
      if (!c) continue;
      view.apply(ctx); ctx.imageSmoothingEnabled = true;
      ctx.globalCompositeOperation = 'color'; ctx.globalAlpha = .85; ctx.drawImage(c, 0, 0, view.sw, view.sh);
      ctx.globalCompositeOperation = 'soft-light'; ctx.globalAlpha = .35; ctx.drawImage(c, 0, 0, view.sw, view.sh);
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    }
    const r = app.res.face;
    if (!r?.faceLandmarks?.length) { app.hint(st.on.size ? 'Show your face to the camera' : 'Pick something to try on'); return !!seg && (st.on.has('hair') || st.on.has('outfit')); }
    app.hint('');
    const lm = filt.filter(r.faceLandmarks[0], t);
    if (st.on.has('lips')) {
      ctx.save(); ctx.beginPath(); path(ctx, view, lm, FACE.lipsOut); path(ctx, view, lm, FACE.lipsIn);
      ctx.clip('evenodd');
      ctx.fillStyle = st.col.lips;
      ctx.globalCompositeOperation = 'color'; ctx.globalAlpha = .75; ctx.fillRect(0, 0, app.W, app.H);
      ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = .35; ctx.fillRect(0, 0, app.W, app.H);
      ctx.restore();
    }
    const wear = WEAR.filter(w => st.on.has(w));
    if (wear.length) { const L = app.layer(); L.show(wear); L.pose(lm, view); }
    return true;
  },
};
