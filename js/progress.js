// Saved progress on this phone only (localStorage): workout reps per day, solved problems, last lens, day streak.
const KEY = 'vizor.progress.v1';
const day = (d = new Date()) => d.toLocaleDateString('en-CA'); // YYYY-MM-DD in local time
function load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }
let P = load(); P.reps ??= {}; P.solved ??= []; P.days ??= [];
let saveT = 0;
function save() { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch {} }, 300); }
function active() { const d = day(); if (P.days[P.days.length - 1] !== d) { P.days.push(d); P.days = P.days.slice(-400); } }

export function addRep(mode) { const d = day(); (P.reps[d] ??= {})[mode] = (P.reps[d][mode] || 0) + 1; active(); save(); }
export function addSolve(input, answer) {
  if (!input || !answer || P.solved[0]?.input === input) return;
  P.solved.unshift({ input, answer, at: Date.now() }); P.solved = P.solved.slice(0, 30); active(); save();
}
export function visit(lens) { P.last = lens; save(); }
export const lastLens = () => P.last;
export const solved = () => P.solved;
export function streak() {
  const set = new Set(P.days); let n = 0; const d = new Date();
  if (!set.has(day(d))) d.setDate(d.getDate() - 1); // today not done yet still keeps yesterday's streak
  while (set.has(day(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
export function repsOn(d = day()) { return Object.values(P.reps[d] || {}).reduce((a, b) => a + b, 0); }
export function week() { // last 7 days, oldest first
  const out = [], d = new Date(); d.setDate(d.getDate() - 6);
  for (let i = 0; i < 7; i++) { const k = day(d); out.push({ k, label: d.toLocaleDateString(undefined, { weekday: 'narrow' }), n: repsOn(k) }); d.setDate(d.getDate() + 1); }
  return out;
}
export function bestDay() { return Math.max(0, ...Object.keys(P.reps).map(repsOn)); }
export function clearAll() { P = { reps: {}, solved: [], days: [] }; try { localStorage.removeItem(KEY); } catch {} }
export const hasAny = () => P.days.length > 0;
