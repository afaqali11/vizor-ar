// Loads MediaPipe vision tasks on demand, with GPU first and CPU as fallback.
import { FilesetResolver, FaceLandmarker, HandLandmarker, PoseLandmarker, ImageSegmenter, ObjectDetector, InteractiveSegmenter } from '../vendor/mediapipe/vision_bundle.mjs';

const base = new URL('../', import.meta.url).href;

// MediaPipe prints routine start-up notes ("INFO: Created TensorFlow Lite delegate") as console errors; keep the console clean.
const cerr = console.error.bind(console);
console.error = (...a) => { if (typeof a[0] === 'string' && /^(INFO|W0000|I0000)/.test(a[0])) return; cerr(...a); };
let filesetP;
const fileset = () => (filesetP ??= FilesetResolver.forVisionTasks(base + 'vendor/mediapipe/wasm'));

const SPECS = {
  face: { cls: FaceLandmarker, file: 'face_landmarker.task', label: 'face tracking', size: 3.8,
    opts: { numFaces: 1, outputFaceBlendshapes: true, minFaceDetectionConfidence: .5, minFacePresenceConfidence: .5, minTrackingConfidence: .5 } },
  hands: { cls: HandLandmarker, file: 'hand_landmarker.task', label: 'hand tracking', size: 7.8,
    opts: { numHands: 2, minHandDetectionConfidence: .5, minHandPresenceConfidence: .5, minTrackingConfidence: .5 } },
  pose: { cls: PoseLandmarker, file: 'pose_landmarker_full.task', label: 'body tracking', size: 9.4,
    opts: { numPoses: 1, minPoseDetectionConfidence: .5, minPosePresenceConfidence: .5, minTrackingConfidence: .5 } },
  seg: { cls: ImageSegmenter, file: 'selfie_multiclass_256x256.tflite', label: 'hair, skin and clothes', size: 16.4,
    opts: { outputCategoryMask: false, outputConfidenceMasks: true } },
  scan: { cls: ObjectDetector, file: 'efficientdet_lite0.tflite', label: 'object detection', size: 7.3,
    opts: { scoreThreshold: .45, maxResults: 12 } },
  touch: { cls: InteractiveSegmenter, file: 'interactive_segmentation.task', parts: 2, label: 'tap to select', size: 30.5, image: true, cpu: true, // runs once per tap; CPU gives steadier masks across phones
    opts: { outputCategoryMask: false, outputConfidenceMasks: true } },
};

const cache = {};
const lastTs = {};

async function download(file, onProgress) {
  const res = await fetch(base + 'models/' + file);
  if (!res.ok) throw new Error('Model download failed: ' + res.status);
  // Content-Length can be the compressed size (hosts like GitHub Pages gzip some files), so use it only for progress.
  const total = +res.headers.get('content-length') || 0;
  if (!res.body) { const b = new Uint8Array(await res.arrayBuffer()); onProgress?.(1); return b; }
  const reader = res.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    if (total) onProgress?.(Math.min(.99, got / total));
  }
  const out = new Uint8Array(got);
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  onProgress?.(1);
  return out;
}

// Large models are stored in parts (free hosts cap file size at 25 MB) and joined here.
async function downloadParts(s, onProgress) {
  if (!s.parts) return download(s.file, onProgress);
  const done = new Array(s.parts).fill(0);
  const bufs = await Promise.all(done.map((_, i) => download(`${s.file}.part${i}`, p => { done[i] = p; onProgress?.(done.reduce((a, b) => a + b, 0) / s.parts); })));
  const out = new Uint8Array(bufs.reduce((a, b) => a + b.length, 0));
  let o = 0; for (const b of bufs) { out.set(b, o); o += b.length; }
  return out;
}

async function create(name, onProgress) {
  const s = SPECS[name];
  const [fs, buf] = await Promise.all([fileset(), downloadParts(s, onProgress)]);
  let lastErr;
  for (const delegate of s.cpu ? ['CPU'] : ['GPU', 'CPU']) {
    try {
      const task = await s.cls.createFromOptions(fs, { baseOptions: { modelAssetBuffer: buf, delegate }, ...(s.image ? {} : { runningMode: 'VIDEO' }), ...s.opts });
      return { task, delegate, buf };
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

export const label = name => SPECS[name].label;
export const sizeMB = name => SPECS[name].size;
export const ready = name => !!cache[name]?.done;

export function load(name, onProgress) {
  if (!cache[name]) {
    const entry = cache[name] = {};
    entry.p = create(name, onProgress).then(r => { Object.assign(entry, r, { done: true }); return entry; },
      e => { delete cache[name]; throw e; });
  }
  return cache[name].p;
}

// Strictly increasing timestamps per task, as MediaPipe requires.
function stamp(name) {
  const t = Math.max(performance.now(), (lastTs[name] || 0) + 1);
  lastTs[name] = t;
  return t;
}

async function fallbackToCpu(name) {
  const e = cache[name];
  if (!e || e.delegate === 'CPU') return;
  e.done = false;
  try { e.task.close(); } catch {}
  const fs = await fileset();
  const s = SPECS[name];
  e.task = await s.cls.createFromOptions(fs, { baseOptions: { modelAssetBuffer: e.buf, delegate: 'CPU' }, ...(s.image ? {} : { runningMode: 'VIDEO' }), ...s.opts });
  e.delegate = 'CPU'; e.done = true;
}

// MediaPipe's tracking graphs need WebGL even when the model runs on the CPU. Without it (iPhone Lockdown Mode,
// some locked-down browsers) every frame finds nothing, so the app says so instead of searching forever.
let hasGL;
export const glOK = () => (hasGL ??= (() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } })());

export function run(name, source) {
  const e = cache[name];
  if (!e?.done || SPECS[name].image) return null; // image-only tasks are called directly
  try {
    if (name === 'seg') {
      let out = null;
      e.task.segmentForVideo(source, stamp(name), r => {
        const masks = r.confidenceMasks || [];
        out = { w: masks[0]?.width || 0, h: masks[0]?.height || 0, conf: masks.map(m => m.getAsFloat32Array().slice()) };
      });
      return out;
    }
    const r = e.task.detectForVideo(source, stamp(name));
    if (e.delegate === 'GPU') guardGpu(name, e, r, source);
    return r;
  } catch (err) {
    console.warn('Tracking error, switching to CPU', err);
    fallbackToCpu(name);
    return null;
  }
}

// Some phones' GPUs run a model without errors yet return nothing. If the GPU finds nothing for a while,
// try the same frame on the CPU once; if the CPU finds something, switch to the CPU for good.
const found = r => !!(r?.faceLandmarks?.length || r?.landmarks?.length || r?.detections?.length);
function guardGpu(name, e, r, source) {
  if (found(r)) { e.misses = 0; e.gpuOk = true; return; }
  if (e.gpuOk || e.probing || (e.probes || 0) >= 2) return; // at most two checks per model
  e.misses = (e.misses || 0) + 1;
  if (e.misses < (source.tagName === 'IMG' ? 3 : 90)) return;
  e.probing = true; e.probes = (e.probes || 0) + 1;
  (async () => {
    try {
      const s = SPECS[name], fs = await fileset();
      const cpu = await s.cls.createFromOptions(fs, { baseOptions: { modelAssetBuffer: e.buf, delegate: 'CPU' }, runningMode: 'VIDEO', ...s.opts });
      if (found(cpu.detectForVideo(source, performance.now()))) { try { e.task.close(); } catch {} e.task = cpu; e.delegate = 'CPU'; lastTs[name] = performance.now() + 1; }
      else { cpu.close(); e.misses = 0; }
    } catch (err) { console.warn(err); }
    e.probing = false;
  })();
}

// Segments whatever is under a point (x, y in 0..1). Returns a confidence mask for that object.
export function segmentAt(source, x, y, newImage = true) {
  const e = cache.touch;
  if (!e?.done) return null;
  let out = null;
  try {
    if (newImage) e.task.setImage(source); // the heavy step: run once per still image
    const m = e.task.segment([{ brushMode: 1 /* POSITIVE */, point: [{ x, y }], isCompleted: true }]);
    if (m) {
      const f = m.getAsFloat32Array(), conf = new Float32Array(f.length);
      let max = 0; for (let i = 0; i < f.length; i++) if (f[i] > max) max = f[i];
      const k = max > 1.5 ? 1 / 255 : 1; for (let i = 0; i < f.length; i++) conf[i] = f[i] * k; // works for 0..1 and 0..255 masks
      out = { w: m.width, h: m.height, conf: [conf] };
      m.close?.();
    }
  } catch (err) { console.warn('Select failed', err); fallbackToCpu('touch'); }
  return out;
}

export { FaceLandmarker, HandLandmarker, PoseLandmarker };

// For the phone check page: which processor each model runs on and how many bytes arrived.
export const info = name => ({ delegate: cache[name]?.delegate, bytes: cache[name]?.buf?.byteLength || 0 });
