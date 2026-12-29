// Solve: point at a printed or neatly written maths problem and see the answer and steps
// pinned under it. "Read and convert" reads any text, converts units, copies or reads it aloud.
// OCR is Tesseract (on the device); maths is math.js plus our own solver.
import { loadMath, solve } from '../solver.js';
import { addSolve } from '../progress.js';

const base = new URL('../../', import.meta.url).href;
let worker = null, workerP = null, busy = false, lastRun = 0, result = null, readText = '', conversions = [], status = '';
const crop = document.createElement('canvas'), cg = crop.getContext('2d', { willReadFrequently: true });

async function getWorker(app) {
  if (worker) return worker;
  workerP ??= (async () => {
    status = 'Loading the text reader (11 MB, once)';
    const mod = await import('../../vendor/tesseract/tesseract.esm.min.js'), createWorker = mod.createWorker || mod.default.createWorker;
    const w = await createWorker('eng', 1, {
      workerPath: base + 'vendor/tesseract/worker.min.js', corePath: base + 'vendor/tesseract/core',
      langPath: base + 'vendor/tesseract/lang', cacheMethod: 'none', gzip: true,
    });
    await loadMath();
    status = '';
    return (worker = w);
  })().catch(e => { workerP = null; status = 'The text reader could not load. Check your connection.'; console.warn(e); });
  return workerP;
}

// Tesseract mixes up + − ÷ : and = on small print. Recount the ink inside each sign's box:
// ÷ is dot, bar, dot; + is one stroke that is about as tall as wide; − is one flat stroke; = is two bars; : is two dots.
function classify(c, bb) {
  const pad = 2, vp = Math.max(6, Math.round((bb.x1 - bb.x0) * .7)), x0 = Math.max(0, bb.x0 - pad), y0 = Math.max(0, bb.y0 - vp), x1 = Math.min(c.width, bb.x1 + pad), y1 = Math.min(c.height, bb.y1 + vp);
  const w = x1 - x0, h = y1 - y0; if (w < 2 || h < 2) return null;
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, w, h).data, ink = new Uint8Array(w * h), lab = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) ink[i] = d[i * 4] < 128;
  const comps = []; const stack = [];
  for (let i = 0; i < w * h; i++) {
    if (!ink[i] || lab[i]) continue;
    const id = comps.length + 1, cc = { n: 0, x0: 1e9, y0: 1e9, x1: -1, y1: -1 }; lab[i] = id; stack.push(i);
    while (stack.length) {
      const j = stack.pop(), x = j % w, y = (j / w) | 0; cc.n++; cc.x0 = Math.min(cc.x0, x); cc.x1 = Math.max(cc.x1, x); cc.y0 = Math.min(cc.y0, y); cc.y1 = Math.max(cc.y1, y);
      for (const k of [j - 1, j + 1, j - w, j + w]) if (k >= 0 && k < w * h && ink[k] && !lab[k] && Math.abs((k % w) - x) <= 1) { lab[k] = id; stack.push(k); }
    }
    comps.push(cc);
  }
  const cx0 = bb.x0 - x0, cx1 = bb.x1 - x0;
  const big = comps.filter(q => q.n >= 3 && (q.x0 + q.x1) / 2 >= cx0 - 1 && (q.x0 + q.x1) / 2 <= cx1 + 1 && q.x0 > 0 && q.x1 < w - 1).sort((a, b) => a.y0 - b.y0);
  if (!big.length) return null;
  const wide = q => (q.x1 - q.x0 + 1) > 1.8 * (q.y1 - q.y0 + 1);
  if (big.length === 3 && wide(big[1]) && !wide(big[0]) && !wide(big[2])) return '÷';
  if (big.length === 2) return wide(big[0]) && wide(big[1]) ? '=' : (!wide(big[0]) && !wide(big[1]) ? ':' : null);
  if (big.length === 1) { const q = big[0], bw = q.x1 - q.x0 + 1, bh = q.y1 - q.y0 + 1; return bh > .6 * bw ? '+' : bw > 1.8 * bh ? '-' : null; }
  return null;
}
function checkSigns(data, c) {
  if (!data.blocks?.length) return data.text || '';
  const lines = [];
  for (const b of data.blocks) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    lines.push((l.words || []).map(w => (w.symbols || []).map(s => {
      if (!/^[+\-−÷:=]$/.test(s.text)) return s.text;
      const k = classify(c, s.bbox); return k && !(k === '-' && s.text === '−') ? k : s.text;
    }).join('')).join(' '));
  }
  return lines.join('\n');
}

// The scan box, in canvas pixels
function box(app, st) {
  const w = app.W * .88, h = st.mode === 'math' ? Math.min(app.H * .16, w * .3) : app.H * .34;
  return { x: (app.W - w) / 2, y: app.H * .26, w, h };
}

// Copies the scan box out of the camera frame, enlarged and turned into clean black-on-white.
function grab(app, b) {
  const v = app.view, toSrc = (px, py) => ({ x: ((v.mirror ? v.W - px : px) - v.ox) / v.s, y: (py - v.oy) / v.s });
  const p = toSrc(b.x, b.y), q = toSrc(b.x + b.w, b.y + b.h);
  const sx = Math.max(0, Math.min(p.x, q.x)), sy = Math.max(0, p.y), sw = Math.min(v.sw - sx, Math.abs(q.x - p.x)), sh = Math.min(v.sh - sy, q.y - p.y);
  if (sw < 20 || sh < 10) return null;
  const k = Math.min(3, 1400 / sw);
  crop.width = Math.round(sw * k); crop.height = Math.round(sh * k);
  cg.imageSmoothingEnabled = true; cg.drawImage(app.src, sx, sy, sw, sh, 0, 0, crop.width, crop.height);
  const img = cg.getImageData(0, 0, crop.width, crop.height), d = img.data, n = d.length / 4, gray = new Uint8Array(n), hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) { const g = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8; gray[i] = g; hist[g]++; }
  // Otsu threshold
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sb = 0, wb = 0, best = 0, th = 128;
  for (let i = 0; i < 256; i++) { wb += hist[i]; if (!wb) continue; const wf = n - wb; if (!wf) break; sb += i * hist[i]; const mb = sb / wb, mf = (sum - sb) / wf, between = wb * wf * (mb - mf) ** 2; if (between > best) { best = between; th = i; } }
  let dark = 0; for (let i = 0; i < n; i++) if (gray[i] < th) dark++;
  const invert = dark > n / 2; // light text on a dark board
  for (let i = 0; i < n; i++) { const on = (gray[i] < th) !== invert; const c = on ? 0 : 255; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = c; d[i * 4 + 3] = 255; }
  cg.putImageData(img, 0, 0);
  return crop;
}

const UNIT_RE = /(-?\d+(?:[.,]\d+)?)\s*(mm|cm|km|m|in(?:ch(?:es)?)?|ft|feet|foot|yd|yards?|mi(?:les?)?|kg|g|lbs?|oz|ml|l|liters?|litres?|gal(?:lons?)?|cups?|°\s?[CF]|deg\s?[CF])\b/gi;
const TO = { mm: 'inch', cm: 'inch', m: 'ft', km: 'mi', inch: 'cm', ft: 'm', yd: 'm', mi: 'km', kg: 'lb', g: 'oz', lb: 'kg', oz: 'g', ml: 'floz', l: 'gal', gal: 'l', cup: 'ml', degC: 'degF', degF: 'degC' };
function unitName(u) {
  u = u.toLowerCase().replace(/\s/g, '');
  if (/^in/.test(u)) return 'inch'; if (/^(ft|feet|foot)$/.test(u)) return 'ft'; if (/^yd|^yard/.test(u)) return 'yd'; if (/^mi/.test(u)) return 'mi';
  if (/^lb/.test(u)) return 'lb'; if (/^lit|^l$/.test(u)) return 'l'; if (/^gal/.test(u)) return 'gal'; if (/^cup/.test(u)) return 'cup';
  if (/c$/.test(u) && /°|deg/.test(u)) return 'degC'; if (/f$/.test(u) && /°|deg/.test(u)) return 'degF';
  return u;
}
function convert(text) {
  const math = globalThis.math, out = [];
  for (const m of text.matchAll(UNIT_RE)) {
    const n = parseFloat(m[1].replace(',', '.')), from = unitName(m[2]), to = TO[from];
    if (!to || !isFinite(n)) continue;
    try { const v = math.unit(n, from).toNumber(to); out.push(`${m[1]} ${m[2].trim()} = ${+v.toPrecision(4)} ${to.replace('deg', '°').replace('inch', 'in').replace('floz', 'fl oz')}`); } catch {}
    if (out.length >= 6) break;
  }
  return out;
}

export default {
  id: 'solve', name: 'Solve', tag: 'Learn', facing: 'environment', switchCamera: true,
  desc: 'Point at a maths problem to see the answer with steps. Or read any text, convert units and hear it aloud.',
  icon: '<path d="M5 5h6M8 2v6M14 6l5 5M19 6l-5 5M5 16h6M14 15h5M14 19h5"/>',
  options: [{ id: 'math', label: 'Maths' }, { id: 'text', label: 'Read and convert' }, { id: 'pause', label: 'Hold result' }],
  initial: () => ({ mode: 'math', pause: false }),
  isOn: (st, id) => id === 'pause' ? st.pause : st.mode === id,
  onOption(st, id) { if (id === 'pause') st.pause = !st.pause; else { st.mode = id; result = null; readText = ''; conversions = []; } },
  needs: () => [],
  enter(app) {
    getWorker(app);
    const hud = app.hudEl();
    hud.onclick = e => {
      const a = e.target.closest('button')?.dataset.act; if (!a) return;
      const text = app.state.solve.mode === 'math' ? (result ? `${result.input}\n${result.steps.join('\n')}\n${result.answer}` : '') : readText;
      if (a === 'copy' && text) navigator.clipboard?.writeText(text).then(() => app.hint('Copied'), () => app.hint('Copy is blocked here', true));
      if (a === 'fix' && result) {
        const st = app.state.solve; st.pause = true; app.refreshOptions();
        hud.querySelector('#fixForm')?.remove();
        const f = document.createElement('form'); f.id = 'fixForm'; f.className = 'xr-search';
        f.innerHTML = '<input id="fixIn" aria-label="Problem as read" enterkeyhint="done"><button class="pill">Solve</button>';
        hud.append(f); const inp = f.querySelector('input'); inp.value = result.input.replace(/×/g, '*').replace(/−/g, '-'); inp.focus();
        f.onsubmit = ev => { ev.preventDefault(); const r = solve(globalThis.math, inp.value); if (r) { result = { ...r, raw: inp.value, t: performance.now() }; addSolve(r.input, r.answer); } else app.hint('That does not look like a maths problem', true); f.remove(); app._hud = null; };
      }
      if (a === 'say' && text && 'speechSynthesis' in window) { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(text.replace(/−/g, ' minus ').replace(/×/g, ' times ').replace(/²/g, ' squared '))); }
    };
  },
  leave(app) { app.hudEl().onclick = null; try { speechSynthesis.cancel(); } catch {} },
  frame(app, st, t) {
    const { ctx } = app, u = app.u, b = box(app, st);
    // dim everything outside the box
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    ctx.beginPath(); ctx.rect(0, 0, app.W, app.H); ctx.roundRect(b.x, b.y, b.w, b.h, 18 * u); ctx.fill('evenodd');
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 * u; ctx.beginPath(); ctx.roundRect(b.x, b.y, b.w, b.h, 18 * u); ctx.stroke();
    if (busy) { const y = b.y + (Math.sin(t / 300) * .5 + .5) * b.h; ctx.strokeStyle = '#ff4f00'; ctx.beginPath(); ctx.moveTo(b.x + 10 * u, y); ctx.lineTo(b.x + b.w - 10 * u, y); ctx.stroke(); }

    if (worker && !busy && !st.pause && t - lastRun > 600) {
      const c = grab(app, b);
      if (c) {
        busy = true; lastRun = t;
        worker.setParameters({ tessedit_pageseg_mode: st.mode === 'math' ? '6' : '3', tessedit_char_whitelist: st.mode === 'math' ? '0123456789+-−=xyXYabcn*/×÷:()[]^.,%²³√? ' : '' })
          .then(() => worker.recognize(c, {}, st.mode === 'math' ? { text: true, blocks: true } : { text: true }))
          .then(({ data }) => {
            const text = (st.mode === 'math' ? checkSigns(data, c) : data.text || '').trim();
            if (st.mode === 'math') { const r = text && solve(globalThis.math, text); if (r && (r.answer || r.steps.length)) { result = { ...r, raw: text, t: performance.now() }; addSolve(r.input, r.answer); } }
            else if (text.length > 3 && data.confidence > 45) { readText = text; conversions = convert(text); }
          })
          .catch(e => console.warn(e))
          .finally(() => { busy = false; if (app.isPhoto()) st.pause = true, app.refreshOptions(); });
      }
    }

    const cardY = b.y + b.h + 14 * u;
    if (st.mode === 'math') {
      if (result) card(ctx, app, b.x, cardY, b.w, [[result.kind, 13, '#55585e', 600], [result.input, 17, '#111214', 500], ...result.steps.map(s => [s, 14, '#33363b', 400]), [result.answer, 24, '#c43c00', 800]]);
      app.hint(status || (result ? '' : 'Fit one problem inside the box, in print or neat handwriting'));
    } else {
      if (readText) card(ctx, app, b.x, cardY, b.w, [...readText.split('\n').filter(Boolean).slice(0, 7).map(s => [s, 15, '#111214', 500]), ...conversions.map(s => [s, 15, '#c43c00', 700])]);
      app.hint(status || (readText ? '' : 'Fit the text inside the box'));
    }
    const has = st.mode === 'math' ? !!result : !!readText;
    if (!document.getElementById('fixForm')) app.hud(has ? `${st.mode === 'math' ? '<button class="pill" data-act="fix">Fix the reading</button>' : ''}<button class="pill" data-act="copy">Copy</button><button class="pill" data-act="say">Read aloud</button>` : '');
    return has;
  },
};

// A white card drawn into the frame, so it also appears in photos and videos.
function card(ctx, app, x, y, w, rows) {
  const u = app.u, pad = 14 * u, lines = [];
  for (const [text, size, color, weight] of rows) {
    ctx.font = `${weight} ${size * u}px Geist, system-ui, sans-serif`;
    let cur = '';
    for (const word of String(text).split(' ')) { const tryit = cur ? cur + ' ' + word : word; if (ctx.measureText(tryit).width > w - pad * 2 && cur) { lines.push([cur, size, color, weight]); cur = word; } else cur = tryit; }
    if (cur) lines.push([cur, size, color, weight]);
  }
  const h = lines.reduce((a, l) => a + l[1] * 1.45 * u, 0) + pad * 2;
  const yy = Math.min(y, app.H - h - 230 * u);
  ctx.fillStyle = 'rgba(255,255,255,.94)'; ctx.beginPath(); ctx.roundRect(x, Math.max(y * .5, yy), w, h, 18 * u); ctx.fill();
  let cy = Math.max(y * .5, yy) + pad;
  ctx.textBaseline = 'top';
  for (const [text, size, color, weight] of lines) { ctx.font = `${weight} ${size * u}px Geist, system-ui, sans-serif`; ctx.fillStyle = color; ctx.fillText(text, x + pad, cy); cy += size * 1.45 * u; }
}
