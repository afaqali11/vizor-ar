// 3D accessories pinned to the face. Rendered by three.js in screen-pixel space,
// with the head pose solved from smoothed landmarks each frame.
import * as THREE from 'three';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';

export const FACE = {
  oval: [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109],
  lipsOut: [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146],
  lipsIn: [78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95],
  eyeR: [33,246,161,160,159,158,157,173,133,155,154,153,145,144,163,7],
  eyeL: [263,466,388,387,386,385,384,398,362,382,381,380,374,373,390,249],
  browR: [70,63,105,66,107,55,65,52,53,46],
  browL: [300,293,334,296,336,285,295,282,283,276],
  irisR: 468, irisL: 473,
};

let layer;
export function getLayer() { return (layer ??= new Layer()); }

class Layer {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.r = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true, premultipliedAlpha: true });
    this.r.setClearColor(0, 0);
    this.r.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    const pm = new THREE.PMREMGenerator(this.r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.2));
    const d = new THREE.DirectionalLight(0xffffff, 1.6); d.position.set(.3, 1, 1); this.scene.add(d);
    this.cam = new THREE.OrthographicCamera(0, 1, 0, -1, -20000, 20000);
    this.rig = new THREE.Group(); this.scene.add(this.rig);
    this.rig.add(headOccluder());
    this.items = {};
  }
  resize(W, H) {
    if (this.W === W && this.H === H) return;
    this.W = W; this.H = H;
    this.r.setPixelRatio(1); this.r.setSize(W, H, false);
    Object.assign(this.cam, { left: 0, right: W, top: 0, bottom: -H });
    this.cam.updateProjectionMatrix();
  }
  show(names) {
    for (const n of names) if (!this.items[n]) { this.items[n] = BUILD[n](); this.rig.add(this.items[n]); }
    for (const [n, o] of Object.entries(this.items)) o.visible = names.includes(n);
  }
  // Solves head position, rotation and scale (pixels per cm) from landmarks.
  pose(lm, view) {
    const P = i => new THREE.Vector3(...view.p3(lm[i]));
    const sgn = view.mirror ? -1 : 1;
    const X = P(263).sub(P(33)).multiplyScalar(sgn);
    const eyeSpan = X.length();
    X.normalize();
    const Y = P(10).sub(P(152));
    Y.sub(X.clone().multiplyScalar(Y.dot(X))).normalize();
    const Z = new THREE.Vector3().crossVectors(X, Y).normalize();
    this.rig.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
    this.rig.position.copy(P(168));
    this.rig.scale.setScalar(eyeSpan / 9.4); // outer eye corners sit about 9.4 cm apart
    this.rig.visible = true;
  }
  hide() { this.rig.visible = false; }
  render(t) {
    for (const o of Object.values(this.items)) if (o.visible && o.userData.tick) o.userData.tick(t);
    this.r.render(this.scene, this.cam);
    return this.canvas;
  }
}

// Invisible head that writes depth, so glasses arms and the back of a crown hide behind it.
function headOccluder() {
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), new THREE.MeshBasicMaterial({ colorWrite: false }));
  m.scale.set(7.4, 10.5, 9.2); m.position.set(0, 1.5, -8.6); m.renderOrder = -1;
  return m;
}

const metal = (c, r = .25) => new THREE.MeshStandardMaterial({ color: c, metalness: 1, roughness: r });
const glass = (c, o) => new THREE.MeshStandardMaterial({ color: c, metalness: .3, roughness: .05, transparent: true, opacity: o, depthWrite: false });

function temples(g, mat, x, y) {
  for (const s of [-1, 1]) {
    const t = new THREE.Mesh(new THREE.BoxGeometry(.25, .35, 9.5), mat);
    t.position.set(s * x, y, -4.9); g.add(t);
  }
}

const BUILD = {
  round() {
    const g = new THREE.Group(), f = metal('#c8a24a', .2), lens = glass('#9fb6c8', .22);
    for (const s of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(2.35, .18, 16, 64), f); ring.position.set(s * 3.2, -.7, .9); g.add(ring);
      const l = new THREE.Mesh(new THREE.CircleGeometry(2.3, 48), lens); l.position.set(s * 3.2, -.7, .88); g.add(l);
    }
    const bridge = new THREE.Mesh(new THREE.TorusGeometry(.9, .14, 12, 32, Math.PI), f); bridge.position.set(0, -.4, .95); g.add(bridge);
    temples(g, f, 5.55, -.4);
    return g;
  },
  shades() {
    const g = new THREE.Group(), f = new THREE.MeshStandardMaterial({ color: '#141414', roughness: .35 }), lens = glass('#1a1a1a', .82);
    const shape = () => { const s = new THREE.Shape(), w = 2.6, h = 1.9, r = .9; s.moveTo(-w + r, h); s.lineTo(w - r, h); s.quadraticCurveTo(w, h, w, h - r); s.lineTo(w * .9, -h + r); s.quadraticCurveTo(w * .85, -h, w * .5, -h); s.lineTo(-w * .5, -h); s.quadraticCurveTo(-w, -h, -w, -h + r); s.lineTo(-w, h - r); s.quadraticCurveTo(-w, h, -w + r, h); return s; };
    for (const s of [-1, 1]) {
      const fr = new THREE.Mesh(new THREE.ExtrudeGeometry(shape(), { depth: .3, bevelEnabled: false }), f); fr.scale.set(s * 1.08, 1.1, 1); fr.position.set(s * 3.2, -.6, .7); g.add(fr);
      const l = new THREE.Mesh(new THREE.ShapeGeometry(shape()), lens); l.scale.set(s, 1, 1); l.position.set(s * 3.2, -.6, 1.05); g.add(l);
    }
    const br = new THREE.Mesh(new THREE.BoxGeometry(1.6, .35, .3), f); br.position.set(0, .3, .85); g.add(br);
    temples(g, f, 5.9, .3);
    return g;
  },
  crown() {
    const g = new THREE.Group(), gold = metal('#e2b33c', .22);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(7.6, 7.3, 2.4, 48, 1, true), gold); band.material.side = THREE.DoubleSide; g.add(band);
    const gems = ['#e0115f', '#1f8fff', '#20c070'];
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2, c = new THREE.Mesh(new THREE.ConeGeometry(.9, 3, 4), gold);
      c.position.set(Math.sin(a) * 7.5, 2.6, Math.cos(a) * 7.5); g.add(c);
      const b = new THREE.Mesh(new THREE.SphereGeometry(.38, 16, 12), gold); b.position.set(Math.sin(a) * 7.5, 4.2, Math.cos(a) * 7.5); g.add(b);
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(.6), new THREE.MeshStandardMaterial({ color: gems[i % 3], metalness: .2, roughness: .05 }));
      gem.position.set(Math.sin(a) * 7.75, 0, Math.cos(a) * 7.75); g.add(gem);
    }
    g.position.set(0, 8.3, -7.6); g.rotation.x = -.12;
    g.userData.tick = t => { g.children.forEach((c, i) => { if (c.geometry.type === 'OctahedronGeometry') c.rotation.y = t / 600 + i; }); };
    return g;
  },
  visor() {
    const g = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(9.6, 9.6, 3.6, 64, 1, true, -1.1, 2.2),
      new THREE.MeshStandardMaterial({ color: '#7ff', emissive: '#18c8ff', emissiveIntensity: .9, transparent: true, opacity: .32, side: THREE.DoubleSide, depthWrite: false, metalness: .6, roughness: .1 }));
    shell.position.set(0, -.6, -7.4); g.add(shell);
    const edgeMat = new THREE.MeshBasicMaterial({ color: '#bff' });
    for (const y of [1.8, -1.8]) {
      const e = new THREE.Mesh(new THREE.TorusGeometry(9.65, .09, 8, 80, 2.2), edgeMat);
      e.rotation.set(Math.PI / 2, 0, Math.PI / 2 - 1.1 + Math.PI); e.position.set(0, -.6 + y, -7.4); g.add(e);
    }
    const scan = new THREE.Mesh(new THREE.CylinderGeometry(9.7, 9.7, .18, 64, 1, true, -1.1, 2.2), new THREE.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: .9, side: THREE.DoubleSide }));
    scan.position.set(0, 0, -7.4); g.add(scan);
    g.userData.tick = t => { scan.position.y = -.6 + Math.sin(t / 420) * 1.6; };
    return g;
  },
};
