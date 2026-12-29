// X-Ray: recognise a product with the camera, then float an exploded 3D view of its parts over it,
// each labelled and explained. Built-in layouts are typical for the kind of product, and the screen
// always says so. "Look up any product" adds Wikipedia and real iFixit teardowns for the exact model.
import * as THREE from 'three';
import { XRAY } from '../xray-data.js';
import { lookup, render } from '../lookup.js';
import { label as pill } from '../util.js';

const KEYS = Object.keys(XRAY);
let R = null, scene, cam, group = null, built = null, amt = 0, yaw = .6, tilt = null, drag = null, rects = [], bbox = null, seen = null, lostAt = 0;

function renderer() {
  if (R) return R;
  const canvas = document.createElement('canvas');
  R = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  R.setClearColor(0, 0); R.outputColorSpace = THREE.SRGBColorSpace; R.setPixelRatio(1);
  scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x555555, 1.6));
  const d = new THREE.DirectionalLight(0xffffff, 1.8); d.position.set(.4, 1, .8); scene.add(d);
  cam = new THREE.OrthographicCamera(0, 1, 0, -1, -50000, 50000);
  return R;
}

function geom(p) {
  const [a, b, c] = p.s;
  if (p.t === 'box') return new THREE.BoxGeometry(a, b, c);
  if (p.t === 'cyl') return new THREE.CylinderGeometry(a, a, b, 40);
  if (p.t === 'torus') return new THREE.TorusGeometry(a, b, 16, 64);
  return new THREE.SphereGeometry(a, 32, 20);
}

function build(key) {
  if (group) { scene.remove(group); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); }
  group = new THREE.Group(); scene.add(group);
  const item = XRAY[key];
  item.parts.forEach((p, i) => {
    const shell = p.hollow, mat = new THREE.MeshStandardMaterial({
      color: p.c, roughness: .45, metalness: .25, transparent: !!(shell || p.glass), opacity: shell ? .18 : p.glass ? .45 : 1,
      emissive: p.glow ? p.c : '#000', emissiveIntensity: p.glow ? .7 : 0, depthWrite: !(shell || p.glass), side: shell ? THREE.DoubleSide : THREE.FrontSide,
    });
    const node = new THREE.Group();
    const add = g => { const m = new THREE.Mesh(g, mat); if (p.scale) m.scale.set(...p.scale); node.add(m); if (shell) node.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 25), new THREE.LineBasicMaterial({ color: p.c, transparent: true, opacity: .8 }))); };
    if (p.keys) { for (let r = 0; r < 4; r++) for (let k = 0; k < 14; k++) { const g = new THREE.BoxGeometry(.6, .35, .6); g.translate(-4.55 + k * .7, 0, -1.05 + r * .7); add(g); } }
    else add(geom(p));
    if (p.pair) { const g2 = geom(p); g2.translate(0, 0, 0); const m2 = new THREE.Mesh(g2, mat); m2.position.set(0, 0, -p.p[2] * 2); node.add(m2); }
    if (p.r) node.rotation.set(...p.r);
    node.position.set(...p.p); node.userData = { i, base: new THREE.Vector3(...p.p), dir: new THREE.Vector3(...p.e), mat };
    group.add(node);
  });
  built = key; amt = 0; tilt = item.tilt;
}

export default {
  id: 'xray', name: 'X-Ray', tag: 'Learn', facing: 'environment', switchCamera: true,
  desc: 'Point at a laptop, phone, camera or appliance to see an exploded 3D view of every part, explained.',
  icon: '<rect x="4" y="4" width="10" height="10" rx="1"/><path d="M10 10l10 10M14 20h6v-6M4 18h4M18 4v4"/>',
  options: [{ id: 'auto', label: 'Auto detect' }, { id: 'explode', label: 'Explode or assemble', action: 1 }, ...KEYS.map(k => ({ id: k, label: XRAY[k].label }))],
  throttle: { scan: 160 },
  initial: () => ({ auto: true, item: null, out: true, sel: null }),
  isOn: (st, id) => id === 'auto' ? st.auto : id === st.item && !st.auto,
  onOption(st, id) {
    if (id === 'auto') { st.auto = true; st.item = null; seen = null; }
    else if (id === 'explode') st.out = !st.out;
    else { st.auto = false; st.item = id; seen = null; bbox = null; }
    st.sel = null;
  },
  needs: st => st.auto ? ['scan'] : [],
  enter(app) {
    const hud = app.hudEl();
    hud.innerHTML = `<div class="xr-top"><span id="xrBadge" class="pill warn-pill"></span><span id="xrSeen" class="pill"></span></div>
      <form id="xrForm" class="xr-search"><input id="xrQ" type="search" placeholder="Look up any product, e.g. MacBook Pro 14" aria-label="Product name" enterkeyhint="search"><button class="pill">Look up</button></form>
      <div id="xrOut" class="xr-out" hidden></div>`;
    app._hud = null;
    const q = hud.querySelector('#xrQ'), out = hud.querySelector('#xrOut');
    hud.querySelector('#xrForm').onsubmit = async e => {
      e.preventDefault(); if (!q.value.trim()) return;
      q.blur(); out.hidden = false; out.innerHTML = '<p>Looking it up</p>';
      out.innerHTML = render(await lookup(q.value)) + '<button type="button" class="pill" id="xrClose">Close</button>';
      out.querySelector('#xrClose').onclick = () => { out.hidden = true; };
    };
    const el = document.getElementById('out');
    this._down = e => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; };
    this._move = e => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved += Math.abs(dx) + Math.abs(dy); yaw += dx * .012; tilt = Math.max(-1.2, Math.min(1.4, (tilt ?? .4) + dy * .008)); drag.x = e.clientX; drag.y = e.clientY; };
    this._up = () => { drag = null; };
    el.addEventListener('pointerdown', this._down); addEventListener('pointermove', this._move); addEventListener('pointerup', this._up);
  },
  leave(app) {
    const el = document.getElementById('out');
    el.removeEventListener('pointerdown', this._down); removeEventListener('pointermove', this._move); removeEventListener('pointerup', this._up);
    app.hudEl().innerHTML = ''; app._hud = null;
  },
  reset() { bbox = null; },
  onTap(app, x, y) {
    const st = app.state.xray, hit = rects.find(r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
    if (hit) st.sel = st.sel === hit.i ? null : hit.i;
  },
  frame(app, st, t) {
    const { ctx, view, W, H } = app, u = app.u;
    // 1. find a supported product in view
    if (st.auto) {
      const dets = (app.res.scan?.detections || []).filter(d => XRAY[d.categories[0].categoryName]);
      dets.sort((a, b) => b.boundingBox.width * b.boundingBox.height - a.boundingBox.width * a.boundingBox.height);
      const d = dets[0];
      if (d) {
        const name = d.categories[0].categoryName, b = d.boundingBox;
        if (!st.item || st.item === name || t - lostAt > 1500) { if (st.item !== name) st.sel = null; st.item = name; }
        if (st.item === name) {
          const x1 = view.x(b.originX / view.sw), x2 = view.x((b.originX + b.width) / view.sw);
          const nb = { x: Math.min(x1, x2), y: view.y(b.originY / view.sh), w: Math.abs(x2 - x1), h: b.height * view.s };
          bbox = bbox ? Object.fromEntries(Object.keys(nb).map(k => [k, bbox[k] * .7 + nb[k] * .3])) : nb;
          seen = `Seen: ${name} ${Math.round(d.categories[0].score * 100)}%`; lostAt = t;
        }
      }
    }
    const key = st.item;
    const badge = document.getElementById('xrBadge'), seenEl = document.getElementById('xrSeen');
    if (!key) {
      app.hint('Point at a laptop, phone, keyboard, mouse, TV, microwave, toaster, hair dryer, bicycle or car, or pick one below');
      if (badge) { badge.hidden = true; seenEl.hidden = true; }
      return false;
    }
    if (built !== key) { renderer(); build(key); }
    const item = XRAY[key];
    if (badge) {
      badge.hidden = false; badge.textContent = `Typical ${item.label.toLowerCase()} layout, not your exact model`;
      seenEl.hidden = false; seenEl.textContent = st.auto ? (seen || 'Looking') : 'Picked by you';
    }
    // 2. animate explode and turn
    amt += ((st.out ? 1 : 0) - amt) * .07;
    if (!drag) yaw += .0035;
    group.rotation.set(tilt ?? item.tilt, yaw, 0);
    for (const node of group.children) {
      const { base, dir, i, mat } = node.userData;
      node.position.copy(base).addScaledVector(dir, amt);
      if (!mat.userData.c) mat.userData.c = mat.emissive.clone();
      if (st.sel === i) mat.emissive.set('#ff4f00'), mat.emissiveIntensity = .6 + .3 * Math.sin(t / 150);
      else mat.emissive.copy(mat.userData.c), mat.emissiveIntensity = XRAY[key].parts[i].glow ? .7 : 0;
    }
    // 3. size and place the model in the space between the top buttons and the detail card, so nothing overlaps
    const sel = st.sel != null ? item.parts[st.sel] : null, showAll = amt > .55;
    const txt = sel ? [sel.n, sel.d] : [item.label, showAll ? 'Tap a label to learn what that part does.' : 'Tap Explode or assemble to take it apart.'];
    const hb = app.hudEl().getBoundingClientRect(), k = W / (document.getElementById('out').clientWidth || W);
    const cardBottom = H - 216 * u, cardTop = cardBottom - detailH(ctx, u, W, txt[1]);
    const top = Math.max(H * .2, hb.bottom * k + 8 * u), bottom = cardTop - 38 * u;
    const fitW = Math.min(W * .78, (bottom - top) * 1.35), s = fitW / (10 + 7 * amt);
    let cx = W / 2, cy = (top + bottom) / 2;
    if (bbox && st.auto) { cx = Math.min(W * .62, Math.max(W * .38, bbox.x + bbox.w / 2)); cy = Math.min(bottom - fitW * .3, Math.max(top + fitW * .3, bbox.y + bbox.h / 2)); }
    group.scale.setScalar(s);
    group.position.set(cx, -cy, 0);
    group.updateMatrixWorld(true);
    // centre the model's bounding box on the anchor
    const bb = new THREE.Box3().setFromObject(group), c = bb.getCenter(new THREE.Vector3());
    group.position.x += cx - c.x; group.position.y += -cy - c.y; group.updateMatrixWorld(true);
    if (R.domElement.width !== W || R.domElement.height !== H) { R.setSize(W, H, false); Object.assign(cam, { left: 0, right: W, top: 0, bottom: -H }); cam.updateProjectionMatrix(); }
    if (bbox && st.auto) { ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.setLineDash([8 * u, 8 * u]); ctx.lineWidth = 2 * u; ctx.strokeRect(bbox.x, bbox.y, bbox.w, bbox.h); ctx.setLineDash([]); }
    ctx.fillStyle = 'rgba(8,10,14,.35)'; ctx.fillRect(0, 0, W, H);
    R.render(scene, cam); ctx.drawImage(R.domElement, 0, 0);
    // 4. labels with leader lines, in two columns so they never overlap
    rects = [];
    const pts = group.children.map(n => { const v = n.getWorldPosition(new THREE.Vector3()); return { i: n.userData.i, x: v.x, y: -v.y }; });
    for (const side of [0, 1]) {
      const col = pts.filter(p => showAll || p.i === st.sel).filter(p => (p.x >= cx) === !!side).sort((a, b) => a.y - b.y);
      const gap = 30 * u;
      let y = top;
      const ys = col.map(p => (y = Math.max(y, Math.min(p.y, bottom)) , y += gap, y - gap));
      const over = ys.length ? ys.at(-1) - bottom : 0; if (over > 0) for (let k = 0; k < ys.length; k++) ys[k] -= over * (k + 1) / ys.length;
      col.forEach((p, k) => {
        const name = item.parts[p.i].n, on = st.sel === p.i;
        ctx.font = `600 ${Math.round(13 * u)}px Geist, system-ui, sans-serif`;
        const w = ctx.measureText(name).width + 16 * u, lx = side ? W - w - 10 * u : 10 * u, ly = ys[k];
        ctx.strokeStyle = on ? '#ff4f00' : 'rgba(255,255,255,.8)'; ctx.lineWidth = 1.5 * u;
        ctx.beginPath(); ctx.moveTo(side ? lx : lx + w, ly + 13 * u); ctx.lineTo(p.x, p.y); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(p.x, p.y, 3.5 * u, 0, 7); ctx.fill();
        pill(ctx, name, lx, ly, u, on ? '#ff4f00' : 'rgba(255,255,255,.92)', on ? '#fff' : '#111214');
        rects.push({ i: p.i, x: lx, y: ly, w, h: 26 * u });
      });
    }
    // 5. detail card for the tapped part (drawn into the frame, so it shows in photos too)
    detail(ctx, u, W, cardBottom, txt);
    app.hint('');
    return true;
  },
};

function wrap(ctx, u, W, body) {
  const pad = 14 * u, w = W - 20 * u;
  ctx.font = `400 ${15 * u}px Geist, system-ui, sans-serif`;
  const words = body.split(' '), lines = []; let cur = '';
  for (const wd of words) { const t = cur ? cur + ' ' + wd : wd; if (ctx.measureText(t).width > w - pad * 2 && cur) { lines.push(cur); cur = wd; } else cur = t; }
  lines.push(cur); return lines;
}
const detailH = (ctx, u, W, body) => 28 * u + 22 * u + wrap(ctx, u, W, body).length * 20 * u;
function detail(ctx, u, W, y, [title, body]) {
  const pad = 14 * u, w = W - 20 * u, x = 10 * u;
  ctx.font = `400 ${15 * u}px Geist, system-ui, sans-serif`;
  const words = body.split(' '), lines = []; let cur = '';
  for (const wd of words) { const t = cur ? cur + ' ' + wd : wd; if (ctx.measureText(t).width > w - pad * 2 && cur) { lines.push(cur); cur = wd; } else cur = t; }
  lines.push(cur);
  const h = pad * 2 + 22 * u + lines.length * 20 * u;
  ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.beginPath(); ctx.roundRect(x, y - h, w, h, 18 * u); ctx.fill();
  ctx.textBaseline = 'top'; ctx.fillStyle = '#111214'; ctx.font = `700 ${17 * u}px Geist, system-ui, sans-serif`; ctx.fillText(title, x + pad, y - h + pad);
  ctx.fillStyle = '#33363b'; ctx.font = `400 ${15 * u}px Geist, system-ui, sans-serif`;
  lines.forEach((l, k) => ctx.fillText(l, x + pad, y - h + pad + 24 * u + k * 20 * u));
}
