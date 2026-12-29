// Place in your room: true-scale 3D furniture and products, a "will it fit" box, or your own model.
// iPhone uses AR Quick Look, Android uses WebXR or Scene Viewer, all through <model-viewer>.
import * as THREE from 'three';
import { GLTFExporter } from '../vendor/GLTFExporter.js';

const $ = id => document.getElementById(id);
const ITEMS = [
  { id: 'chair', label: 'Lounge chair' }, { id: 'sofa', label: 'Three-seat sofa' }, { id: 'tv', label: '55-inch TV', wall: true },
  { id: 'lamp', label: 'Floor lamp' }, { id: 'plant', label: 'Plant' }, { id: 'sculpture', label: 'Sculpture' },
];
let mv, ready = false, current = 'chair', blobURL = null;

export const placeTile = {
  id: 'place', name: 'Place in Room', tag: 'Shop', desc: 'Drop true-size furniture, a custom box or your own 3D product into your room before you buy.',
  icon: '<path d="M3 9l9-5 9 5v8l-9 5-9-5z"/><path d="M3 9l9 5 9-5M12 14v8"/>',
};

export async function openPlace(onBack) {
  $('placeBack').onclick = onBack;
  if (!ready) {
    $('placeNote').textContent = 'Loading the 3D viewer';
    await import('../vendor/model-viewer.min.js');
    mv = document.createElement('model-viewer');
    for (const [k, v] of Object.entries({ ar: '', 'ar-modes': 'webxr scene-viewer quick-look', 'ar-scale': 'fixed', 'camera-controls': '', 'touch-action': 'pan-y', 'shadow-intensity': '1', 'environment-image': 'neutral', exposure: '1.05', 'auto-rotate': '', 'interaction-prompt': 'none', alt: '3D model to place in your room' })) mv.setAttribute(k, v);
    const slot = document.createElement('span'); slot.slot = 'ar-button'; slot.hidden = true; mv.append(slot); // we use our own button
    $('mvHost').append(mv);
    mv.addEventListener('load', showDims);
    mv.addEventListener('ar-status', e => { if (e.detail.status === 'failed') $('placeNote').textContent = 'AR could not start on this phone. Check that Google Play Services for AR is installed (Android) or use Safari (iPhone).'; });
    $('items').innerHTML = ITEMS.map(i => `<button class="chip" data-id="${i.id}">${i.label}</button>`).join('');
    $('items').onclick = e => { const b = e.target.closest('.chip'); if (b) pick(b.dataset.id); };
    $('fit').onsubmit = e => { e.preventDefault(); makeBox(); };
    $('glbIn').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) useBlob(f, 'your model', false); };
    $('arBtn').onclick = () => {
      if (mv.canActivateAR) mv.activateAR();
      else $('placeNote').textContent = 'Room placement needs a phone: Safari on iPhone or Chrome on Android with AR support. You can still turn and zoom the model here.';
    };
    ready = true;
    pick('chair');
  }
  $('placeNote').textContent = 'Drag to turn it, pinch to zoom, then view it in your room at true size.';
}

function setActive(id) { current = id; [...$('items').children].forEach(b => b.classList.toggle('on', b.dataset.id === id)); }

function pick(id) {
  const it = ITEMS.find(i => i.id === id);
  setActive(id);
  mv.setAttribute('ar-placement', it.wall ? 'wall' : 'floor');
  mv.src = new URL('../models3d/' + id + '.glb', import.meta.url).href;
}

function showDims() {
  try { const d = mv.getDimensions(); $('dims').textContent = `${Math.round(d.x * 100)} × ${Math.round(d.z * 100)} × ${Math.round(d.y * 100)} cm`; } catch {}
}

function useBlob(blob, name, wall) {
  if (blobURL) URL.revokeObjectURL(blobURL);
  blobURL = URL.createObjectURL(blob);
  setActive(null);
  mv.setAttribute('ar-placement', wall ? 'wall' : 'floor');
  mv.src = blobURL;
  $('placeNote').textContent = `Showing ${name}. Turn it here, or place it in your room at true size.`;
}

// A see-through box with solid edges, at the exact size typed in: the quickest way to check a fridge or wardrobe fits.
async function makeBox() {
  const cm = id => Math.min(800, Math.max(1, parseFloat($(id).value) || 0)) / 100;
  const w = cm('fw'), d = cm('fd'), h = cm('fh');
  const scene = new THREE.Scene(), g = new THREE.BoxGeometry(w, h, d); g.translate(0, h / 2, 0);
  scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#ff4f00', transparent: true, opacity: .35, roughness: .6 })));
  const e = .012, edge = new THREE.MeshStandardMaterial({ color: '#ff4f00', roughness: .4 });
  const X = (w - e) / 2, Z = (d - e) / 2, Y0 = e / 2, Y1 = h - e / 2, ih = h - e; // edges sit inside the box, so outside size stays exact
  for (const [sx, sy, sz, x, y, z] of [
    [w, e, e, 0, Y0, Z], [w, e, e, 0, Y0, -Z], [w, e, e, 0, Y1, Z], [w, e, e, 0, Y1, -Z],
    [e, e, d, X, Y0, 0], [e, e, d, -X, Y0, 0], [e, e, d, X, Y1, 0], [e, e, d, -X, Y1, 0],
    [e, ih, e, X, h / 2, Z], [e, ih, e, -X, h / 2, Z], [e, ih, e, X, h / 2, -Z], [e, ih, e, -X, h / 2, -Z]]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), edge); m.position.set(x, y, z); scene.add(m);
  }
  const ab = await new GLTFExporter().parseAsync(scene, { binary: true });
  useBlob(new Blob([ab], { type: 'model/gltf-binary' }), `your box (${Math.round(w * 100)} × ${Math.round(d * 100)} × ${Math.round(h * 100)} cm)`, false);
}
