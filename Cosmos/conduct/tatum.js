// tatum.js — the grid under what was played (Conductor, 2026-12-01). PURE; times in seconds.
// The tatum is the COARSEST pulse on which every note sits. That is a different question from "which pulse is most
// surprising": a 16th clave's strongest pulse is often an 8th or a dotted 8th that half its notes miss.
//
// A pulse of period τ spells a note as its place within a slot. With notes spread by sd around the pulse, that saves
// ln(τ / (sd·√(2πe))) nats a note against a note that could be anywhere in the slot. Halving τ keeps the same sd and
// loses ln 2 a note; doubling it past the truth throws notes half a slot off and loses far more. So the most saving
// per note IS the coarsest pulse that fits.
//
// `maxSpread` guards the one reading that beats it: n even notes a bar. A son clave is 16/5 of a slot apart on average,
// a tresillo 16/6, and once the hands are loose those even pulses fit a whole clave about as well as its 16ths do. They
// leave it 30–60 ms off, though, the same way every bar, which is not how hands miss.

const TWO_PI = 2 * Math.PI, LOG_NORMAL = 0.5 * Math.log(TWO_PI * Math.E);

/** circular fit of one period: { sd (seconds, corrected for the fitted phase and period), phase (seconds) } */
function fitPulse(times, tau) {
  let C = 0, S = 0;
  for (const t of times) { const a = TWO_PI * t / tau; C += Math.cos(a); S += Math.sin(a); }
  const K = times.length, phase = Math.atan2(S, C) / TWO_PI * tau;
  let sum = 0;
  for (const t of times) { const d = (t - phase) / tau, off = (d - Math.round(d)) * tau; sum += off * off; }
  return { sd: Math.sqrt(sum / Math.max(1, K - 2)), phase };
}

/** least-squares period and phase through the slots the notes round to */
function refine(times, tau, phase) {
  let t = tau, p = phase;
  for (let pass = 0; pass < 3; pass++) {
    const ks = times.map(x => Math.round((x - p) / t)), n = times.length;
    const mk = ks.reduce((a, b) => a + b, 0) / n, mx = times.reduce((a, b) => a + b, 0) / n;
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) { num += (ks[i] - mk) * (times[i] - mx); den += (ks[i] - mk) ** 2; }
    if (!(den > 0)) break;
    t = num / den; p = mx - mk * t;
  }
  return { period: t, phase: p };
}

/** strikes closer than this are one onset (a chord's fingers) */
export const FLAM_SECONDS = 0.035;
/** one onset a gesture: each strike's first time */
export function onsetsOf(times, flam = FLAM_SECONDS) {
  const out = [];
  for (const t of [...times].filter(Number.isFinite).sort((a, b) => a - b)) if (!out.length || t - out.at(-1) >= flam) out.push(t);
  return out;
}

/** What a take must save, in nats a note, to be called: random takes of this many notes stay under it 98 times in 100
 *  at the slowest playing measured (mean gap 0.66 s), and oftener when faster (tests/assert-tatum.mjs). */
export const savingFloor = notes => 9.4 / notes;

/**
 * times → { period, origin (a slot time at or before the first note), spread (seconds, rms), slots (each note's slot),
 * saving (nats a note), notes }, or null: too few notes, or nothing a random take would not show.
 */
export function readTatum(times, { minPeriod = 0.09, maxPeriod = 1.2, minNotes = 6, floorSpread = 0.006, maxSpread = 0.028, floor = savingFloor } = {}) {
  const on = onsetsOf(times), K = on.length;
  if (K < minNotes) return null;
  const t0 = on[0], rel = on.map(t => t - t0), span = rel.at(-1);
  if (!(span > 0)) return null;
  const top = Math.min(maxPeriod, span / 2);
  let best = null;
  // a step fine enough that no note slides more than a tenth of a slot across the span
  for (let tau = minPeriod; tau <= top; tau *= 1 + 0.1 * tau / span) {
    const f = fitPulse(rel, tau);
    if (f.sd > maxSpread) continue;
    const saving = Math.log(tau / Math.max(f.sd, floorSpread)) - LOG_NORMAL;
    if (!best || saving > best.saving) best = { tau, saving, ...f };
  }
  if (!best || best.saving < floor(K)) return null;
  const r = refine(rel, best.tau, best.phase);
  let first = Math.round(-r.phase / r.period);
  const slots = rel.map(t => Math.round((t - r.phase) / r.period) - first);
  const origin = t0 + r.phase + first * r.period;
  const spread = Math.sqrt(slots.reduce((s, k, i) => s + (on[i] - origin - k * r.period) ** 2, 0) / K);
  return { period: r.period, origin, spread, slots, saving: best.saving, notes: K };
}
