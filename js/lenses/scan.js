// Scan and count: live object detection (80 everyday object types) with counts, for stock checks and quick inventories.
import { label } from '../util.js';

let frozen = null, smooth = new Map();

export default {
  id: 'scan', name: 'Scan & Count', tag: 'Work', facing: 'environment', switchCamera: true,
  desc: 'Point at a shelf, desk or street. It labels everyday objects and counts them live.',
  icon: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  options: [{ id: 'freeze', label: 'Freeze count' }],
  throttle: { scan: 110 },
  initial: () => ({ freeze: false }),
  isOn: (st, id) => st[id],
  onOption(st, id) { st[id] = !st[id]; frozen = null; },
  needs: () => ['scan'],
  reset() { smooth.clear(); frozen = null; },
  frame(app, st) {
    const { ctx, view } = app, u = app.u;
    let dets = app.res.scan?.detections || [];
    if (st.freeze) frozen ??= dets; else frozen = null;
    if (frozen) dets = frozen;
    const counts = {};
    for (const d of dets) {
      const b = d.boundingBox, c = d.categories[0], name = c.categoryName;
      counts[name] = (counts[name] || 0) + 1;
      const x1 = view.x(b.originX / view.sw), x2 = view.x((b.originX + b.width) / view.sw);
      const x = Math.min(x1, x2), y = view.y(b.originY / view.sh), w = Math.abs(x2 - x1), h = b.height * view.s;
      brackets(ctx, x, y, w, h, u);
      label(ctx, `${name} ${Math.round(c.score * 100)}%`, x, Math.max(0, y - 30 * u), u);
    }
    // counts change slowly on screen so they don't flicker
    for (const k of new Set([...smooth.keys(), ...Object.keys(counts)])) smooth.set(k, (smooth.get(k) || 0) * .7 + (counts[k] || 0) * .3);
    const shown = [...smooth].filter(([, v]) => v > .5).sort((a, b) => b[1] - a[1]);
    app.hud(shown.map(([k, v]) => { const n = Math.round(v); return `<span class="pill">${n} ${n === 1 ? k : plural(k)}</span>`; }).join(''));
    app.hint(dets.length ? '' : 'Point at everyday objects: cups, bottles, laptops, chairs, people');
    return dets.length > 0;
  },
};

function brackets(ctx, x, y, w, h, u) {
  const k = Math.min(w, h) * .22;
  ctx.strokeStyle = '#ff4f00'; ctx.lineWidth = 3 * u; ctx.lineCap = 'round';
  ctx.beginPath();
  for (const [px, py, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) { ctx.moveTo(px, py + sy * k); ctx.lineTo(px, py); ctx.lineTo(px + sx * k, py); }
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,79,0,.08)'; ctx.fillRect(x, y, w, h);
}

// "2 dog" reads wrong: English plurals for the detector's labels.
function plural(k) {
  const irr = { person: 'people', mouse: 'mice', knife: 'knives', sheep: 'sheep', skis: 'skis', scissors: 'scissors', 'wine glass': 'wine glasses', bus: 'buses', couch: 'couches', bench: 'benches', sandwich: 'sandwiches', 'potted plant': 'potted plants' };
  return irr[k] || (/(s|x|ch|sh)$/.test(k) ? k + 'es' : /[^aeiou]y$/.test(k) ? k.slice(0, -1) + 'ies' : k + 's');
}
