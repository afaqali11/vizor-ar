// Turns OCR text into maths and solves it: arithmetic, percentages, linear and quadratic
// equations with steps, any other one-variable equation numerically, 2x2 linear systems,
// simplification, and checking whether a written equation is true.

let mathP;
export function loadMath() {
  if (globalThis.math) return Promise.resolve(globalThis.math);
  return (mathP ??= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/math/math.js', import.meta.url).href;
    s.onload = () => res(globalThis.math); s.onerror = rej;
    document.head.append(s);
  }));
}

const FUNCS = new Set(['sqrt', 'sin', 'cos', 'tan', 'log', 'ln', 'exp', 'abs', 'pi', 'e']);

// OCR text -> clean expression lines
export function clean(raw) {
  return raw.split(/\n+/).map(line => {
    let s = ' ' + line + ' ';
    // Keep written fractions whole so 1/2 ÷ 1/4 is (1/2)/(1/4) = 2, not 1/2/1/4
    if (s.includes('÷')) s = s.replace(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/g, '($1/$2)');
    s = s.replace(/[−–—]/g, '-').replace(/[÷]/g, '/').replace(/[×·•∙]/g, '*').replace(/²/g, '^2').replace(/³/g, '^3')
      .replace(/[“”"']/g, '').replace(/[\[{]/g, '(').replace(/[\]}]/g, ')');
    // OCR look-alikes next to digits
    s = s.replace(/(?<=\d)[Oo](?=\d)|(?<=\d)[Oo]\b|\b[Oo](?=\d)/g, '0').replace(/(?<=\d)[lI|](?=\d)|\b[lI|](?=\d)/g, '1')
      .replace(/(?<=\d)S(?=\d)/g, '5').replace(/(?<=\d)B(?=\d)/g, '8');
    s = s.replace(/√\s*\(/g, 'sqrt(').replace(/√\s*([0-9.]+|[a-z])/gi, 'sqrt($1)');
    s = s.replace(/(\d),(\d{3})(?!\d)/g, '$1$2').replace(/(\d),(\d)/g, '$1.$2');
    s = s.replace(/(\d+(?:\.\d+)?)\s*%\s*(?:of\b|(?=\d))/gi, '($1/100)*').replace(/%/g, '/100'); // "25% of 80", or "25% 80" when 'of' is not read
    s = s.replace(/([\d)])\s*:\s*(?=[\d(])/g, '$1/');
    const hasEq = s.includes('=');
    // "3 x 4" or "3x4" with no equation is multiplication
    if (!hasEq && !/[a-wyz]/i.test(s.replace(/sqrt|sin|cos|tan|log|ln|exp|abs|pi/gi, ''))) s = s.replace(/(\d)\s*[xX]{1,3}\s*(?=\d)/g, '$1*');
    // a power read as a plain digit: "x2 - 9 = 0" is x² - 9 = 0
    if (hasEq) s = s.replace(/\b([xXyY])([23])(?=\s*[-+=)]|\s*$)/g, '$1^$2');
    s = s.replace(/X/g, 'x').replace(/Y/g, 'y');
    s = s.replace(/\s+/g, '').replace(/=\??$/, '').replace(/\?/g, '');
    s = s.replace(/[^0-9a-z+\-*/^().=]/gi, '');
    s = s.replace(/^[=+*/^]+|[+\-*/^]+$/g, '');
    return s;
  }).filter(s => /\d/.test(s) && s.length >= 2);
}

const vars = (math, expr) => [...new Set(math.parse(expr).filter(n => n.isSymbolNode && !FUNCS.has(n.name)).map(n => n.name))];

export function fmt(math, n, frac = true) {
  if (typeof n === 'object' && n && 're' in n) {
    const re = fmt(math, n.re), im = Math.abs(n.im);
    return n.im === 0 ? re : `${n.re ? re + (n.im < 0 ? ' − ' : ' + ') : n.im < 0 ? '−' : ''}${im === 1 ? '' : fmt(math, im)}i`;
  }
  if (typeof n !== 'number') n = Number(n);
  if (!isFinite(n)) return String(n);
  if (Math.abs(n - Math.round(n)) < 1e-10) return String(Math.round(n)).replace('-', '−');
  try {
    const f = math.fraction(n);
    if (frac && Number(f.d) <= 200 && Math.abs(Number(f.n) / Number(f.d) * Number(f.s) - n) < 1e-10)
      return `${f.s < 0 ? '−' : ''}${f.n}/${f.d} ≈ ${+n.toPrecision(6)}`.replace('-', '−');
  } catch {}
  return String(+n.toPrecision(8)).replace('-', '−');
}
const pretty = s => s.replace(/\s*\*\s*/g, '×').replace(/-/g, '−').replace(/sqrt/g, '√').replace(/\s*\^\s*2/g, '²').replace(/\s*\^\s*3/g, '³');
// coefficient text: 1x -> x, -1x -> −x, 0.25 -> 1/4
function coef(math, n) {
  if (Math.abs(n - 1) < 1e-12) return '';
  if (Math.abs(n + 1) < 1e-12) return '−';
  const t = fmt(math, n).split(' ≈')[0];
  return t.includes('/') ? `(${t})` : t;
}
const term = (math, n, v, first) => {
  const sign = n < 0 ? (first ? '−' : ' − ') : (first ? '' : ' + ');
  return sign + coef(math, Math.abs(n)) + v;
};

export function solve(math, raw) {
  const lines = clean(raw);
  if (!lines.length) return null;
  const eqs = lines.filter(l => (l.match(/=/g) || []).length === 1);
  try {
    if (eqs.length >= 2) {
      const r = system(math, eqs.slice(0, 2));
      if (r) return r;
    }
    const line = eqs[0] || lines[0];
    if (line.includes('=')) return equation(math, line);
    return expression(math, line);
  } catch (e) {
    return null;
  }
}

function expression(math, s) {
  const v = vars(math, s);
  if (!v.length) {
    const val = math.evaluate(s);
    return { kind: 'Calculate', input: pretty(s), steps: [], answer: '= ' + fmt(math, typeof val === 'object' && val.re === undefined ? Number(val) : val, s.includes('/')) };
  }
  const simp = math.simplify(s).toString();
  let expanded = simp;
  try { expanded = math.rationalize(s).toString(); } catch {}
  return { kind: 'Simplify', input: pretty(s), steps: expanded !== simp ? ['Simplified: ' + pretty(simp)] : [], answer: '= ' + pretty(expanded) };
}

function equation(math, s) {
  const [lhs, rhs] = s.split('=');
  if (!lhs || !rhs) return null;
  const f = `(${lhs})-(${rhs})`, v = vars(math, f);
  if (!v.length) {
    const a = math.evaluate(lhs), b = math.evaluate(rhs), ok = Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(a));
    return { kind: 'Check', input: pretty(s), steps: [`Left side = ${fmt(math, a)}`, `Right side = ${fmt(math, b)}`], answer: ok ? 'Correct ✓' : `Not equal: ${pretty(lhs)} is ${fmt(math, a)}`, ok };
  }
  if (v.length > 1) return { kind: 'Equation', input: pretty(s), steps: ['This needs a second equation for ' + v.join(' and ') + '. Fit both lines in the box.'], answer: '' };
  const x = v[0];
  let poly = null;
  try { poly = math.rationalize(f, {}, true); } catch {}
  const c = poly?.coefficients?.map(Number);
  if (c && poly.variables.length === 1 && c.length === 2 && c[1] !== 0) {
    const root = -c[0] / c[1];
    return { kind: 'Linear equation', input: pretty(s), steps: [`Collect terms: ${term(math, c[1], x, true)}${c[0] ? (c[0] < 0 ? ' − ' : ' + ') + fmt(math, Math.abs(c[0])).split(' ≈')[0] : ''} = 0`, `${term(math, c[1], x, true)} = ${fmt(math, -c[0]).split(' ≈')[0]}`, ...(Math.abs(c[1]) !== 1 ? [`Divide both sides by ${fmt(math, c[1]).split(' ≈')[0]}`] : [])], answer: `${x} = ${fmt(math, root)}` };
  }
  if (c && poly.variables.length === 1 && c.length === 3 && c[2] !== 0) {
    const [C, B, A] = c, D = B * B - 4 * A * C;
    const steps = [`Standard form: a = ${fmt(math, A)}, b = ${fmt(math, B)}, c = ${fmt(math, C)}`, `Discriminant b² − 4ac = ${fmt(math, D)}`, `${x} = (−b ± √D) / 2a`];
    let answer;
    if (Math.abs(D) < 1e-12) answer = `${x} = ${fmt(math, -B / (2 * A))}`;
    else if (D > 0) { const r = [(-B + Math.sqrt(D)) / (2 * A), (-B - Math.sqrt(D)) / (2 * A)].sort((p, q) => p - q); answer = `${x} = ${fmt(math, r[0])}  or  ${x} = ${fmt(math, r[1])}`; }
    else { const re = -B / (2 * A), im = Math.sqrt(-D) / (2 * Math.abs(A)); answer = `${x} = ${fmt(math, math.complex(re, im))}  or  ${fmt(math, math.complex(re, -im))}`; steps.push('No real roots, so the roots are complex'); }
    return { kind: 'Quadratic equation', input: pretty(s), steps, answer };
  }
  // anything else in one variable: find real roots numerically
  const g = math.compile(f), F = t => { try { const y = g.evaluate({ [x]: t }); return typeof y === 'number' ? y : NaN; } catch { return NaN; } };
  const roots = [];
  const N = 6000, lo = -100, hi = 100;
  let pa = lo, fa = F(pa);
  for (let i = 1; i <= N; i++) {
    const pb = lo + (hi - lo) * i / N, fb = F(pb);
    if (isFinite(fa) && isFinite(fb) && (fa === 0 || fa * fb < 0)) {
      let a = pa, b = pb, ya = fa;
      for (let k = 0; k < 80; k++) { const m = (a + b) / 2, ym = F(m); if (ya * ym <= 0) b = m; else { a = m; ya = ym; } }
      const r = (a + b) / 2;
      if (Math.abs(F(r)) < 1e-6 * Math.max(1, Math.abs(fa) + Math.abs(fb)) && !roots.some(q => Math.abs(q - r) < 1e-6)) roots.push(r);
    }
    pa = pb; fa = fb;
  }
  return { kind: 'Equation', input: pretty(s), steps: [roots.length > 4 ? `Solved numerically: ${roots.length} solutions between −100 and 100, nearest 4 shown` : 'Solved numerically between −100 and 100'], answer: roots.length ? roots.sort((p, q) => Math.abs(p) - Math.abs(q)).slice(0, 4).map(r => `${x} ≈ ${String(+r.toPrecision(7)).replace('-', '−')}`).join('   ') : 'No real solution found between −100 and 100' };
}

function system(math, eqs) {
  const fs = eqs.map(s => { const [l, r] = s.split('='); return `(${l})-(${r})`; });
  const v = [...new Set(fs.flatMap(f => vars(math, f)))].sort();
  if (v.length !== 2) return null;
  const G = fs.map(f => math.compile(f)), at = (i, p, q) => G[i].evaluate({ [v[0]]: p, [v[1]]: q });
  const co = [0, 1].map(i => { const c = at(i, 0, 0); return [at(i, 1, 0) - c, at(i, 0, 1) - c, -c]; });
  for (const i of [0, 1]) { const [a, b, c] = co[i]; if (Math.abs(at(i, 2, 3) - (2 * a + 3 * b - c)) > 1e-6) return null; } // not linear
  const [[a1, b1, c1], [a2, b2, c2]] = co, det = a1 * b2 - a2 * b1;
  const steps = [`${term(math, a1, v[0], true)}${term(math, b1, v[1], false)} = ${fmt(math, c1).split(' ≈')[0]}`, `${term(math, a2, v[0], true)}${term(math, b2, v[1], false)} = ${fmt(math, c2).split(' ≈')[0]}`, `Determinant = ${fmt(math, det).split(' ≈')[0]}`];
  if (Math.abs(det) < 1e-12) return { kind: 'System of equations', input: eqs.map(pretty).join('   '), steps, answer: 'No single solution: the lines are parallel or the same' };
  return { kind: 'System of equations', input: eqs.map(pretty).join('   '), steps, answer: `${v[0]} = ${fmt(math, (c1 * b2 - c2 * b1) / det)},  ${v[1]} = ${fmt(math, (a1 * c2 - a2 * c1) / det)}` };
}
