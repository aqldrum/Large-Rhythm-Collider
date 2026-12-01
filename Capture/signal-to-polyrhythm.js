// signal-to-polyrhythm.js — tapped onsets in, a ranked fleet of LRC polyrhythms out.
//
// SHARED: Cosmos Travel's Tap pad reads it (Cosmos/workers/tap-worker.js). Anything that turns taps into rhythms imports this.
// PURE: no DOM, no WebAudio, no clock; its one import is its own log.js. Node and browser.
//
// Score everywhere: the log-likelihood ratio, in nats, of "a pulse" over "taps scattered at random". A pulse with N slots
// in the span, H of them tapped, against a chance p that a random tap lands in a slot's ±ε window:
//     q = H / N,   LLR = N · [ q·ln(q/p) + (1−q)·ln((1−q)/(1−p)) ]   (0 when q ≤ p)
// A dense grid costs itself its empty slots and a wide window its own p, so denominators cannot inflate for free.

import { log } from './log.js';

const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
const gcdBig = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
export const lcmBig = (xs) => xs.reduce((g, v) => { const b = BigInt(v); return (g / gcdBig(g, b)) * b; }, 1n);
const mod = (a, m) => ((a % m) + m) % m;
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const llr = (H, N, p) => { const q = Math.min(H / N, 1 - 1e-9); return q > p ? N * (q * log(q / p) + (1 - q) * log((1 - q) / (1 - p))) : 0; };

/** composite onsets of a polyrhythm, from its layers alone (inclusion–exclusion over gcds; Composer/core/row.js agrees) */
export function onsetCount(layers) {
  let n = 0;
  for (let m = 1; m < 1 << layers.length; m++) {
    let g = 0, size = 0;
    layers.forEach((l, j) => { if (m & (1 << j)) { g = gcd(g, l); size++; } });
    n += size & 1 ? g : -g;
  }
  return n;
}

/** has the row at least `min` tones? A tone is a gap up to octaves, so: distinct odd parts of gaps; stops at `min`. */
export function hasTones(layers, min = 3) {
  const grid = Number(lcmBig(layers)), step = layers.map((l) => grid / l), at = layers.map(() => 0), seen = new Set();
  for (let prev = 0; prev < grid;) {
    let t = grid;
    for (let j = 0; j < layers.length; j++) { while (at[j] * step[j] <= prev) at[j]++; t = Math.min(t, at[j] * step[j]); }
    let g = t - prev; while (g % 2 === 0) g /= 2;
    seen.add(g); if (seen.size >= min) return true;
    prev = t;
  }
  return false;
}

/** 2.1 taps → times in seconds from 0, weights in (0, 1], drift. detrendDrift: the tempo change (± 10 % at most) under which
 *  the taps are most periodic, kept only when it buys ≥ 4 nats. */
export function normalizeTaps(events, { detrendDrift = false, jitterMs = 22 } = {}) {
  const raw = events.map((e) => (typeof e === 'number' ? { t: e, v: 1 } : { t: e.tMs, v: e.vel ?? 1 })).filter((e) => Number.isFinite(e.t) && e.v > 0).sort((a, b) => a.t - b.t);
  const taps = raw.filter((e, i) => i === 0 || e.t - raw[i - 1].t >= 25);
  if (!taps.length) return { times: [], weights: [], spanSec: 0, driftPct: 0 };
  const vmax = Math.max(...taps.map((e) => e.v)), weights = taps.map((e) => e.v / vmax);
  const base = taps.map((e) => (e.t - taps[0].t) / 1000), span = base.at(-1);
  if (!detrendDrift || base.length < 8 || span <= 0) return { times: base, weights, spanSec: span, driftPct: 0 };
  const warp = (a) => base.map((t) => t + (a * t * (t - span)) / (2 * span));
  // the pulse's surprise, less its spread (a hit window alone is flat over several % of drift)
  const at = (a) => {
    const w = warp(a), eps = jitterMs / 1000;
    return Math.max(0, ...scanPulses(w, { jitterMs }).slice(0, 3).map((c) => { const q = refine(w, c.tau, c.phase, eps); const off = q.err / (0.6 * eps); return c.score - 0.5 * q.hits.length * (off * off); }));
  };
  const zero = at(0);
  let best = { a: 0, s: zero };
  for (let a = -0.1; a <= 0.1001; a += 0.02) { const s = at(a); if (s > best.s) best = { a, s }; }
  for (const a of [best.a - 0.01, best.a - 0.005, best.a + 0.005, best.a + 0.01]) { if (Math.abs(a) <= 0.1) { const s = at(a); if (s > best.s) best = { a, s }; } }
  if (best.s < zero + 4) best = { a: 0, s: zero };
  return { times: warp(best.a), weights, spanSec: span, driftPct: best.a * 100 };
}

/** best phase of period τ over the taps, by a window of 2ε sliding round the circle; refined by least squares */
function fitPulse(times, tau, eps, span) {
  const ph = times.map((t) => mod(t, tau)).sort((a, b) => a - b), K = ph.length;
  let H = 0, lo = 0, at = 0;
  for (let i = 0, j = 0; i < K; i++) {
    if (j < i) j = i;
    while (j + 1 < i + K && (j + 1 < K ? ph[j + 1] : ph[j + 1 - K] + tau) - ph[i] <= 2 * eps) j++;
    if (j - i + 1 > H) { H = j - i + 1; lo = ph[i]; at = ph[i] + ((j < K ? ph[j] : ph[j - K] + tau) - ph[i]) / 2; }
  }
  return { tau, phase: mod(at, tau), H };
}
const slotsIn = (span, tau, phase, eps) => Math.max(1, Math.floor((span - phase + eps) / tau) + 1);
const chance = (K, eps, span) => Math.min(0.9, (K * 2 * eps) / Math.max(span, 1e-6));

/** matched taps of pulse (τ, φ), one a slot; with least-squares τ, φ and the rms error */
function refine(times, tau, phase, eps) {
  let t = tau, p = phase, hit = [], err = 0;
  for (let pass = 0; pass < 3; pass++) {
    const bySlot = new Map();
    times.forEach((x, i) => { const k = Math.round((x - p) / t), d = Math.abs(x - p - k * t); if (d <= eps && !(bySlot.get(k)?.d <= d)) bySlot.set(k, { d, i, k }); });
    hit = [...bySlot.values()];
    if (hit.length < 2) break;
    const mk = mean(hit.map((h) => h.k)), mx = mean(hit.map((h) => times[h.i]));
    let a = 0, b = 0;
    for (const h of hit) { a += (h.k - mk) * (times[h.i] - mx); b += (h.k - mk) * (h.k - mk); }
    if (b > 0) { t = a / b; p = mx - t * mk; }
    err = Math.sqrt(mean(hit.map((h) => { const off = times[h.i] - p - h.k * t; return off * off; })));
  }
  return { tau: t, phase: mod(p, t), hits: hit.map((h) => h.i), err };
}

/** every period in range (a log grid fine enough that no slot drifts past ε over the span), best first, peaks only */
export function scanPulses(times, { jitterMs = 22, minPeriodSec = 0.08, maxPeriodSec = 2.5 } = {}) {
  const eps = jitterMs / 1000, span = times.at(-1) - times[0], K = times.length;
  if (K < 3 || span <= 0) return [];
  const p = chance(K, eps, span), out = [], hi = Math.min(maxPeriodSec, span * 0.75);
  for (let tau = minPeriodSec; tau <= hi; tau *= 1 + eps / span / 1.5) {
    const f = fitPulse(times, tau, eps, span), N = slotsIn(span, tau, f.phase, eps);
    if (f.H >= 3) out.push({ ...f, score: llr(Math.min(f.H, N), N, p) });
  }
  out.sort((a, b) => b.score - a.score);
  const peaks = [];
  for (const c of out) { if (c.score <= 0 || peaks.length >= 24) break; if (!peaks.some((q) => Math.abs(q.tau / c.tau - 1) < 0.025)) peaks.push(c); }
  return peaks;
}

/** the surprise (nats) a pulse must clear: the max over a random take's whole scan is under 14.4 in 95 % of takes */
export const surpriseFloor = (fineness) => 18 - 5 * fineness;
/** the same for a joint lock (noise: median 13, 95 % under 16.5): at or over it a lock is said to be found */
export const LOCK_FLOOR = 17;
/** what a lock must reach to be offered at all: LOCK_FLOOR at low fineness, down to 9 (a 'tentative' reading) at ½ and up */
export const offerFloor = (f) => Math.max(9, LOCK_FLOOR - Math.max(0, f - 0.25) * 32);

/** 2.2 independent periods, strongest first, each read from what the ones before left (soft peel: 0.15 of a tap remains) */
export function extractPeriods(times, weights, { maxLayers = 4, jitterMs = 22, fineness = 0.5, ...range } = {}) {
  const eps = jitterMs / 1000, K = times.length, span = K ? times.at(-1) - times[0] : 0, periods = [], rest = [...weights];
  if (K < 3 || span <= 0) return { periods, residualRatio: 1 };
  const peaks = scanPulses(times, { jitterMs, ...range }), p = chance(K, eps, span);
  for (; periods.length < maxLayers;) {
    let best = null;
    for (const c of peaks) {
      const r = refine(times, c.tau, c.phase, eps);
      if (!(r.tau > 0) || r.hits.length < 3) continue;
      if (periods.some((q) => { const x = Math.max(q.periodSec, r.tau) / Math.min(q.periodSec, r.tau), n = Math.round(x); return n <= 6 && Math.abs(x / n - 1) < 0.03; })) continue;
      const N = slotsIn(span, r.tau, r.phase, eps), fresh = r.hits.reduce((s, i) => s + rest[i] / weights[i], 0), share = fresh / r.hits.length;
      const score = llr(Math.min(r.hits.length, N), N, p) * share;
      if (!best || score > best.score) best = { r, score };
    }
    if (!best || best.score < surpriseFloor(fineness) * (periods.length ? 0.5 : 1)) break;
    periods.push({ periodSec: best.r.tau, phaseSec: best.r.phase, hits: best.r.hits.length, errMs: best.r.err * 1000, score: best.score });
    for (const i of best.r.hits) rest[i] *= 0.15;
  }
  return { periods, residualRatio: rest.reduce((a, b) => a + b, 0) / weights.reduce((a, b) => a + b, 0) };
}

/** taps on layer l of a cycle T with downbeat t0: a bit a tap (first 30 taps per word) */
export const layerHits = (times, T, t0, l, eps) => times.map((t) => { const d = mod(t - t0, T / l); return Math.min(d, T / l - d) <= eps; });

/** Mode 1 (known T, t0) and the joint reading of Mode 2: the subset of layers 2..maxLayer whose composite best predicts the taps.
 *  Composite slots are the polyrhythm's own onsets; each layer past the first pays ln(maxLayer) for being named. */
export function layersInCycle(times, T, t0, { jitterMs = 22, maxLayer = 16, maxLayers = 4 } = {}) {
  const eps = jitterMs / 1000, K = times.length, span = times.at(-1) - times[0], p = chance(K, eps, span);
  const hits = new Map(); for (let l = 2; l <= maxLayer; l++) if (T / l > 2 * eps) hits.set(l, layerHits(times, T, t0, l, eps));
  const scoreOf = (set) => {
    const u = new Array(K).fill(false); for (const l of set) hits.get(l).forEach((h, i) => { if (h) u[i] = true; });
    const H = u.filter(Boolean).length, N = Math.max(H, Math.round((onsetCount(set) * span) / T) + 1);
    return { H, score: llr(H, N, p) - (set.length - 1) * log(maxLayer) };
  };
  let set = [], best = { score: -Infinity, H: 0 };
  for (; set.length < maxLayers;) {
    let pick = null;
    for (const l of hits.keys()) {
      if (set.some((s) => s % l === 0 || l % s === 0)) continue;
      const s = scoreOf([...set, l]);
      if (s.score > (pick?.score ?? best.score)) pick = { l, ...s };
    }
    if (!pick) break;
    set = [...set, pick.l]; best = pick;
  }
  if (set.length < 2) return null;
  const layers = set.sort((a, b) => b - a), g = layers.reduce(gcd);
  return { layers: layers.map((l) => l / g), T: T / g, t0, score: best.score, hits: best.H };
}

/** the cycle (T, t0) the whole take is most surprisingly locked to, over the strongest pulses read as layer 2..maxLayer */
export function lockCycle(times, { jitterMs = 22, maxLayer = 16, peaks = 16, ...o } = {}) {
  const found = new Map(), eps = jitterMs / 1000;
  for (const c of scanPulses(times, { jitterMs, ...o }).slice(0, peaks)) {
    const r = refine(times, c.tau, c.phase, eps);
    if (!(r.tau > 0)) continue;
    for (let l1 = 2; l1 <= maxLayer; l1++) for (let k = 0; k < l1; k++) {
      const hit = layersInCycle(times, r.tau * l1, r.phase + k * r.tau, { jitterMs, maxLayer });
      if (!hit) continue;
      const key = hit.layers.join(':');
      if (!(found.get(key)?.score >= hit.score)) found.set(key, hit);
    }
  }
  return [...found.values()].sort((a, b) => b.score - a.score);
}

/** real periods of a locked reading's layers, each fitted to its own taps alone (what the finer tiers approximate) */
export function layerPeriods(times, lock, { jitterMs = 22 } = {}) {
  return lock.layers.map((l) => { const r = refine(times, lock.T / l, mod(lock.t0, lock.T / l), jitterMs / 1000); return r.hits.length >= 2 && r.tau > 0 ? r.tau : lock.T / l; });
}

/** 2.3 real periods → LRC layers: n for the slowest layer, the others n·τ_slowest/τ_j rounded, to `maxLayer`; the Pareto
 *  frontier of (ratio error, onsets). Layers are swept, not groupings: 11:8:5:3 is n = 3 here, grouping 120 there. */
export function quantizePeriodsToLayers(periodsSec, { maxLayer = 64, maxOnsets = 250000, maxGrid = Number.MAX_SAFE_INTEGER, minTones = 3, minOnsets = 0, maxError = Infinity } = {}) {
  const ps = [...periodsSec].filter((x) => x > 0).sort((a, b) => a - b), slow = ps.at(-1), out = new Map();
  if (ps.length < 2) return [];
  for (let n = 1; n <= maxLayer; n++) {
    const raw = ps.map((tau) => Math.max(1, Math.round((n * slow) / tau)));
    if (raw[0] > maxLayer) break;
    const relError = Math.max(...ps.map((tau, j) => Math.abs((raw[j] / n) * (tau / slow) - 1)));
    const c = describe([...raw].sort((a, b) => b - a), ps, raw, { maxOnsets, maxGrid, minTones });
    if (c && c.onsets >= minOnsets && relError <= maxError && !out.has(c.layers.join(':'))) out.set(c.layers.join(':'), { ...c, relError });
  }
  const all = [...out.values()].sort((a, b) => a.relError - b.relError || a.onsets - b.onsets);
  return all.filter((c) => !all.some((d) => d !== c && d.relError <= c.relError && d.onsets < c.onsets)).sort((a, b) => a.onsets - b.onsets);
}

/** a layer tuple as an LRC one (no layer dividing another, gcd 1), or null when the LRC or the caps refuse it */
export function describe(sorted, ps, raw, { maxOnsets = 250000, maxGrid = Number.MAX_SAFE_INTEGER, minTones = 3 } = {}) {
  let ls = [...new Set(sorted)];
  ls = ls.filter((l) => !ls.some((m) => m > l && m % l === 0));
  if (ls.length < 2) return null;
  const g = ls.reduce(gcd);
  ls = ls.map((l) => l / g);
  const gridB = lcmBig(ls);
  if (gridB > BigInt(maxGrid)) return null;
  const onsets = onsetCount(ls);
  if (onsets > maxOnsets || !hasTones(ls, minTones)) return null;
  const grid = Number(gridB), kept = ps.map((tau, j) => [raw[j] / g, tau]).filter(([l]) => ls.includes(l)), cycleSec = mean(kept.map(([l, tau]) => l * tau));
  return { layers: ls, groupings: ls.map((l) => grid / l), grid, onsets, cycleSec };
}

/** how the candidate's onsets sit on the taps: rms ms from each tap to the nearest onset, best downbeat among the taps */
function fitError(times, layers, T) {
  if (onsetCount(layers) > 400) return null;   // a row that dense is everywhere: the number would say nothing
  let best = Infinity;
  for (const t0 of times) {
    const e = Math.sqrt(mean(times.map((t) => { let d = Infinity; for (const l of layers) { const m = mod(t - t0, T / l); d = Math.min(d, m, T / l - m); } return d * d; })));
    if (e < best) best = e;
  }
  return best * 1000;
}

const tierOf = (onsets) => (onsets < 50 ? 'coarse' : onsets <= 10000 ? 'sweet' : 'cosmic');

/** 2.4 taps → { fleet, diagnostics }. mode: 'free' (2, falling to 3A) | 'loop' (1: opts.loopSec) | 'layers' (0: opts.periods) */
export function buildCandidateFleet(events, { mode = 'free', fineness = 0.5, detrendDrift = false, jitterMs = 22, minTones = 3, maxOnsets = 250000, loopSec = null, periods = null, size = 8 } = {}) {
  const f = Math.min(1, Math.max(0, fineness)), taps = normalizeTaps(events, { detrendDrift, jitterMs }), { times, weights } = taps;
  const diagnostics = { mode, taps: times.length, spanSec: taps.spanSec, driftPct: taps.driftPct, extraction: null, recovered: [], tooFewTones: [], periods: [] };
  const caps = { maxOnsets, minTones }, pool = [];
  const add = (c, how, score) => { if (c) pool.push({ ...c, mode: how, mdlScore: score }); };
  const addExact = (layers, T, how, score) => {
    const ps = layers.map((l) => T / l), c = describe(layers, ps, layers, caps);
    if (c) add({ ...c, cycleSec: T, relError: 0 }, how, score);
    else if (!hasTones(layers, minTones)) diagnostics.tooFewTones.push(layers);
  };
  // a band a budget (its own frontier: near an exact 5:4 a shared one drops every finer reading), taken in turn
  const finer = (ps, how, score, maxError = 0.015) => {
    const bands = [[12, 0], [Math.round(16 + f * 120), 50], [Math.round(60 + f * 450), Math.round(150 + f * 450)]]
      .map(([maxLayer, minOnsets]) => quantizePeriodsToLayers(ps, { maxLayer, minOnsets, maxError, ...caps }).slice(-2).reverse());
    for (let i = 0; i < 2; i++) for (const q of bands) if (q[i]) add(q[i], how, score);
  };
  let ps = null;
  if (mode === 'layers') { ps = periods ?? []; diagnostics.extraction = 'tapped'; finer(ps, 'tapped', 0); }
  else if (mode === 'loop' && loopSec > 0 && times.length >= 2) {
    const lock = layersInCycle(times, loopSec, 0, { jitterMs, maxLayer: Math.round(16 + f * 48) });
    if (lock) { diagnostics.extraction = 'loop'; diagnostics.recovered.push(lock.layers); addExact(lock.layers, lock.T, 'loop', lock.score); ps = layerPeriods(times, lock, { jitterMs }); finer(ps, 'loop', lock.score); }
  } else if (times.length >= 4) {
    const locks = lockCycle(times, { jitterMs }).filter((l) => l.score >= offerFloor(f)).slice(0, 3);
    const how = locks.length && locks[0].score >= LOCK_FLOOR ? 'locked' : 'tentative';
    for (const l of locks) { diagnostics.recovered.push(l.layers); addExact(l.layers, l.T, how, l.score); }
    if (locks.length) { diagnostics.extraction = how; ps = layerPeriods(times, locks[0], { jitterMs }); finer(ps, how, locks[0].score); }
    else {
      const x = extractPeriods(times, weights, { jitterMs, fineness: f });
      if (x.periods.length >= 2) { diagnostics.extraction = 'periods'; ps = x.periods.map((q) => q.periodSec); finer(ps, 'periods', x.periods[0].score); }
    }
  }
  // 3A: nothing periodic stood out (or nothing playable came of it): the gaps themselves, as pulses
  if (!pool.length && mode !== 'layers') {
    const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => b - a), distinct = [];
    for (const g of gaps) if (g >= 0.04 && !distinct.some((d) => Math.abs(d / g - 1) < 0.04)) distinct.push(g);
    if (distinct.length >= 2) { diagnostics.extraction = 'gap-motif'; for (let k = Math.min(4, distinct.length); k >= 2 && !pool.length; k--) { ps = distinct.slice(0, k); finer(ps, 'gap-motif', 0, Infinity); } }
  }
  diagnostics.periods = ps ?? [];
  const seen = new Set(), fleet = [];
  for (const c of pool) { const k = c.layers.join(':'); if (seen.has(k)) continue; seen.add(k); fleet.push({ ...c, tier: tierOf(c.onsets), suggestedCycleSeconds: Math.min(60, Math.max(0.5, c.cycleSec)), fitErrorMs: fitError(times, c.layers, c.cycleSec) }); }
  return { fleet: fleet.slice(0, size), diagnostics };
}
