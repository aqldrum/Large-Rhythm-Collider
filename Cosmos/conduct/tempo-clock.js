// tempo-clock.js — taps in, a beat and its anchors out (Conductor, 2026-12-01). PURE: times are seconds, given by the
// caller, on one clock (the AudioContext's). The beat lives in WALL time: the universal tick's rate never moves it.

const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/**
 * Tap tempo. tap(t) → null until `minTaps`, then { period, origin, taps, spread }: a least-squares beat over the last
 * `window` taps. `origin` is the fitted time of the FIRST tap of the run, which is taken as the downbeat (proposed).
 * One missed beat is bridged. A tap that fits no beat of the run starts a new run from the tap before it, and a pause
 * of more than `pauseBeats` starts one from itself.
 */
export function createTapTempo({ minTaps = 4, window = 16, minPeriod = 0.2, maxPeriod = 2, pauseBeats = 2.6, tolerance = 0.25 } = {}) {
  let run = [];   // { t, k }
  const reset = () => { run = []; };
  function fit() {
    const pts = run.slice(-window), n = pts.length;
    const mk = pts.reduce((s, p) => s + p.k, 0) / n, mt = pts.reduce((s, p) => s + p.t, 0) / n;
    let num = 0, den = 0;
    for (const p of pts) { num += (p.k - mk) * (p.t - mt); den += (p.k - mk) ** 2; }
    const period = num / den, origin = mt - period * mk;
    const spread = Math.sqrt(pts.reduce((s, p) => s + (p.t - origin - p.k * period) ** 2, 0) / n);
    return { period, origin, taps: run.length, spread };
  }
  function tap(t) {
    if (!Number.isFinite(t)) return null;
    const last = run.at(-1);
    if (last && t - last.t < minPeriod / 2) return null;            // a bounce
    if (!last || t - last.t > maxPeriod * 1.5) { run = [{ t, k: 0 }]; return null; }
    const gaps = []; for (let i = 1; i < run.length; i++) gaps.push((run[i].t - run[i - 1].t) / (run[i].k - run[i - 1].k));
    const beat = gaps.length ? median(gaps.slice(-window)) : null, gap = t - last.t;
    if (beat === null) { run.push({ t, k: 1 }); return null; }
    if (gap > pauseBeats * beat) { run = [{ t, k: 0 }]; return null; }
    const k = Math.max(1, Math.round(gap / beat));
    if (k > 2 || Math.abs(gap / beat - k) > tolerance) { run = [{ t: last.t, k: 0 }, { t, k: 1 }]; return null; }   // a new tempo
    run.push({ t, k: last.k + k });
    if (run.length < minTaps) return null;
    const out = fit();
    return out.period >= minPeriod && out.period <= maxPeriod ? out : null;
  }
  return { tap, reset, get count() { return run.length; } };
}

/**
 * The anchors of a beat: slots of period / subdivision from `origin`, numbered …−1, 0, 1…; slot 0 is a downbeat.
 * Book with slotsUntil(lastSlot, until): each slot comes out exactly once however the windows fall.
 */
export function createAnchorGrid({ period, origin = 0, subdivision = 4, beatsPerBar = 4 } = {}) {
  if (!(period > 0) || !Number.isFinite(origin)) throw new Error('An anchor grid needs a period and an origin.');
  if (!Number.isInteger(subdivision) || subdivision < 1 || !Number.isInteger(beatsPerBar) || beatsPerBar < 1) throw new Error('Subdivision and beats per bar are whole numbers.');
  const step = period / subdivision, perBar = subdivision * beatsPerBar;
  const mod = (a, m) => ((a % m) + m) % m;
  const timeOf = slot => origin + slot * step;
  const describe = slot => ({ slot, time: timeOf(slot), bar: Math.floor(slot / perBar), slotInBar: mod(slot, perBar), beat: mod(slot, subdivision) === 0, downbeat: mod(slot, perBar) === 0 });
  return Object.freeze({
    period, origin, subdivision, beatsPerBar, step, perBar, timeOf, describe,
    /** the last slot at or before a time */
    slotAt: time => { let s = Math.floor((time - origin) / step); if (timeOf(s + 1) <= time) s++; else if (timeOf(s) > time) s--; return s; },
    nearest: time => describe(Math.round((time - origin) / step)),
    slotsUntil(lastSlot, until, max = 4096) {
      const out = [];
      for (let s = lastSlot + 1; timeOf(s) <= until && out.length < max; s++) out.push(describe(s));
      return out;
    },
  });
}

/**
 * The tick rate while a groove is locked (Avery, 2026-12-01: hold the rate). SPEED's law ties the rate to how many notes
 * the CURRENT chord has, so a chord change would re-deal every slot. Locked:
 *   propose(rate)    the law's own answer: remembered, not used
 *   scale(factor)    SPEED was turned: the held rate moves by the same factor, at once
 *   field(density)   the sky around the player changed. `density` is chord-independent (the summed referenceDensity of
 *                    the sounding stars): a pending rate only once it differs past the hysteresis
 *   downbeat()       the pending rate, taken here and nowhere else → the new rate, or null
 *   unlock()         back to the law
 */
export function createRateLatch({ hysteresis = 0.06, min = 1, max = 8000 } = {}) {
  // held and pending are kept UNCLAMPED and clamped when read, so SPEED turned past the clamp and back comes back
  let law = 0, held = null, reference = 0, pending = null, pendingDensity = 0;
  const clamp = r => Math.max(min, Math.min(max, r));
  return {
    get locked() { return held !== null; },
    get rate() { return held !== null ? clamp(held) : law; },
    get pending() { return pending === null ? null : clamp(pending); },
    lock(rate, density) {
      if (!(rate > 0)) return null;
      held = rate; reference = density > 0 ? density : 0; pending = null;
      return clamp(held);
    },
    unlock() { held = null; pending = null; return law; },
    propose(rate) { if (rate > 0) law = rate; return held !== null ? clamp(held) : law; },
    scale(factor) {
      if (held === null || !(factor > 0)) return null;
      held *= factor;
      if (pending !== null) pending *= factor;
      return clamp(held);
    },
    field(density) {
      if (held === null || !(density > 0)) return null;
      if (!(reference > 0)) { reference = density; return null; }       // locked over an empty sky: this is the first reading
      const want = held * reference / density, a = clamp(want), b = clamp(held);
      pending = Math.abs(a - b) / Math.max(a, b) > hysteresis ? want : null;
      if (pending !== null) pendingDensity = density;
      return pending === null ? null : a;
    },
    downbeat() {
      if (held === null || pending === null) return null;
      held = pending; reference = pendingDensity; pending = null;
      return clamp(held);
    },
  };
}
