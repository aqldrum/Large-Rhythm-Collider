// assert-tatum.mjs — the grid under what was played. Rates are MEASURED on patterns the reader was not tuned on (it was
// tuned on son, a funk clave, 0·2·5·8·11·13, tresillo and four on the floor), with bars a little under what was measured.
import { onsetsOf, readTatum, savingFloor } from '../conduct/tatum.js';

let PASS = true;
const check = (label, ok, detail = '') => { if (!ok) PASS = false; console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`); };
console.log('═══ CONDUCTOR TATUM — assertions ═══');
const rng = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const gauss = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

// slots a bar, the pattern, its true coarsest slot (in slots)
const HELD_OUT = {
  rumba: [16, [0, 3, 7, 10, 12], 1], bossa: [16, [0, 3, 6, 10, 13], 1], gahu: [16, [0, 3, 6, 10, 14], 1], clavinet: [16, [0, 2, 3, 5, 6, 9, 11, 12, 14], 1],
  offbeats: [16, [0, 2, 3, 7, 8, 10, 13], 1], eighths: [16, [0, 2, 4, 6, 10, 12], 2], bembe: [12, [0, 2, 4, 5, 7, 9, 11], 1], swing: [12, [0, 3, 5, 6, 9, 11], 1],
};
const N = 60;
function rates(jitterMs, bars, seed) {
  const r = rng(seed), out = {};
  for (const [name, [perBar, pattern, coarse]] of Object.entries(HELD_OUT)) {
    let right = 0, silent = 0;
    for (let k = 0; k < N; k++) {
      const slot = perBar === 16 ? 15 / (80 + r() * 50) : 20 / (80 + r() * 50), t = [];
      for (let b = 0; b < bars; b++) for (const s of pattern) t.push(50 + (b * perBar + s) * slot + jitterMs / 1000 * gauss(r));
      const x = readTatum(t);
      if (!x) silent++; else if (Math.abs(x.period / (slot * coarse) - 1) < 0.02) right++;
    }
    out[name] = { right: right / N, silent: silent / N, wrong: (N - right - silent) / N };
  }
  return out;
}
const show = o => Object.entries(o).map(([k, v]) => `${k} ${(100 * v.right).toFixed(0)}/${(100 * v.silent).toFixed(0)}/${(100 * v.wrong).toFixed(0)}`).join('  ');
const mean = (o, k) => Object.values(o).reduce((s, v) => s + v[k], 0) / Object.keys(o).length;

console.log('\n  Held-out patterns: right / silent / wrong, %');
const bars = [[8, 2, 0.95, 0.03], [8, 4, 0.98, 0.02], [14, 4, 0.92, 0.06], [14, 8, 0.95, 0.04], [20, 8, 0.88, 0.1]];
for (const [jit, n, floor, wrongCap] of bars) {
  const o = rates(jit, n, 100 + jit * 10 + n);
  check(`${jit} ms, ${n} bars: right ≥ ${Math.round(100 * floor)} %, wrong ≤ ${Math.round(100 * wrongCap)} %`, mean(o, 'right') >= floor && mean(o, 'wrong') <= wrongCap,
    `${(100 * mean(o, 'right')).toFixed(0)} % right, ${(100 * mean(o, 'wrong')).toFixed(0)} % wrong · ${show(o)}`);
}

console.log('\n  Random takes');
{
  const r = rng(77); let called = 0, n = 0;
  for (const K of [6, 8, 10, 14, 20, 28, 40]) for (const gap of [0.15, 0.3, 0.6]) for (let i = 0; i < 60; i++) {
    let t = 0; const ts = [0]; while (ts.length < K) { t += -Math.log(1 - r()) * gap + 0.06; ts.push(t); }
    n++; if (readTatum(ts)) called++;
  }
  check('a grid is read into at most 3 % of takes with none', called / n <= 0.03, `${called} of ${n}`);
  check('the floor falls as notes accumulate', savingFloor(40) < savingFloor(6));
}

console.log('\n  The answer');
{
  const slot = 0.137, pattern = [0, 3, 7, 10, 12], t = []; for (let b = 0; b < 4; b++) for (const s of pattern) t.push(9.4 + (b * 16 + s) * slot);
  const x = readTatum(t);
  check('a clean take gives the slot, the spread and every note\'s place', x && Math.abs(x.period / slot - 1) < 1e-6 && x.spread < 1e-6 && x.slots.slice(0, 6).join() === '0,3,7,10,12,16' && x.notes === 20);
  check('origin is a slot time at the first note', Math.abs(x.origin - 9.4) < 1e-6);
  const chords = t.flatMap(v => [v, v + 0.008, v + 0.021]);
  check('a chord\'s fingers are one onset', onsetsOf(chords).length === 20 && Math.abs(readTatum(chords).period / slot - 1) < 1e-6);
  check('order does not matter, and non-numbers are dropped', Math.abs(readTatum([...t].reverse().concat(NaN)).period / slot - 1) < 1e-6);
  check('too few notes, or none, say nothing', readTatum([]) === null && readTatum([1, 2, 3]) === null && readTatum([5, 5, 5, 5, 5, 5, 5]) === null);
  const late = t.map(v => v + 1e4);
  check('a late start on a long-running clock reads the same', Math.abs(readTatum(late).period / slot - 1) < 1e-5);
}
console.log(PASS ? '\nALL PASS' : '\nFAILURES');
process.exit(PASS ? 0 : 1);
