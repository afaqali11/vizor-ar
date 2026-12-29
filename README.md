# Vizor AR

A free augmented-reality web app for iPhone and Android. It runs in the phone's browser, installs to the
home screen like an app, and works offline after the first visit. All tracking runs on the phone: nothing the
camera sees is uploaded.

## Lenses
| Lens | What it does | Tech |
|---|---|---|
| Face FX | Neon face mesh, holo visor, face paint, laser eyes that react to expressions | MediaPipe Face Landmarker (478 points, 52 expressions) |
| Try-On | 3D glasses and crown pinned to the head, lipstick, hair colour, outfit colour | Face Landmarker + selfie multiclass segmentation + three.js |
| X-Ray | Recognises a product and floats an exploded, labelled 3D view of its parts over it. Look up any product for Wikipedia info and real iFixit teardowns | Object detector + built-in typical layouts + Wikipedia and iFixit public APIs |
| Solve | Point at a maths problem: answer and steps on screen. Or read any text, convert units, copy, read aloud | Tesseract OCR + math.js + own solver |
| Recolour | Tap a wall, sofa or car to see it in a new colour with real light and shadow | MediaPipe Interactive Segmenter |
| Air Draw | Pinch to draw in the air, energy orbs, finger light trails | Hand Landmarker |
| Body FX | Background swap (blur, studio, space, your photo), aura, neon skeleton | Segmentation + Pose Landmarker |
| Body Coach | Posture alerts at your desk; counts squats, push-ups, curls, jumping jacks | Pose Landmarker joint angles |
| Scan & Count | Labels and counts 80 kinds of everyday objects | EfficientDet-Lite0 |
| Place in Room | True-size furniture, a "will it fit" box of any size, or your own .glb model in your room | model-viewer (AR Quick Look on iPhone, WebXR / Scene Viewer on Android) |

Precise tracking: every landmark stream is smoothed with a One Euro filter (steady when still, no lag when moving),
models run on the GPU with automatic CPU fallback.

## Put it online for free
It needs https for the camera. Any static host works; no build step.

**Cloudflare Pages**: Workers & Pages → Create → Pages → Upload assets → drag this folder → Deploy.
The `_headers` file sets caching and camera permission. Every file is under Cloudflare's 25 MB limit.

**GitHub Pages**: push this folder to a repository → Settings → Pages → deploy from the main branch.

To try it on a computer: `python3 -m http.server` in this folder, then open http://localhost:8000.

## Honest limits
- iPhone Safari has no WebXR, so world-anchored AR on iPhone is only in Place in Room (via AR Quick Look).
  Camera lenses work the same on both phones.
- X-Ray shows a typical layout for the kind of product, never the exact model, and says so on screen.
  For exact parts, use its iFixit lookup.
- Solve reads printed or neat handwriting best. Check the line it read; "Fix the reading" lets you correct it.
- Models download once on first use of each lens (4 to 31 MB each) and are then cached.

## Licences
three.js (MIT), MediaPipe Tasks (Apache 2.0), model-viewer (Apache 2.0), Tesseract.js (Apache 2.0), math.js (Apache 2.0).
Licence texts are in `vendor/`.
