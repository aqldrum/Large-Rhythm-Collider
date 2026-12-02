// node-drums.js — Conductor DRUMS (Avery, 2026-12-02): with RHYTHM locked, the ratios just OUTSIDE the current chord's tone
// windows play their own rhythms' onsets as drums — "a regular node that tried to play but its envelope was clipped or
// muted". Tuned by ear in the drum lab (git-ignored Cosmos/labs/drum-lab.html); the numbers below are Avery's.
//
// RULED: the band starts at the chord's tone window (15¢, the policy's tolerance) and reaches DRUM_SOUND.band; it is
// measured from the CURRENT CHORD's pitch classes, never all twelve (a drum near a non-chord pitch class sounded unrelated
// to the harmony). The same GRIP gates drums and tones. No samples: the body is the Brass row voice, clipped.
//
// The pure half (mask, events, hit spec, accents, flam guard) runs in Node; playNodeDrum is the only Web Audio here.
import { matchHarmonyTarget } from './harmony-policy.js';
import { LAYER_NAMES, maskedActions } from '../conduct/onset-index.js';

export const DRUM_SOUND = Object.freeze({
  band: 44,            // ¢ from a chord tone: the band's outer edge
  attackMs: 2.2,
  decayNearMs: 428,    // a ratio just outside the tone window rings this long (an open stroke)…
  decayFarMs: 98,      // …one at 50¢ this long (a dead knock)
  curve: 2.25,         // >1 keeps near ratios open longer
  foldHz: 243,         // octaves down until at or below this
  layerSpread: 2,      // layer A two octaves lower, B one lower, C one higher, D two higher
  blipSemis: 8,        // skin: start this sharp…
  blipMs: 13,          // …and fall to pitch over this long
  noise: 1.5,          // hand slap level (× the body's peak, × SLAP_GAIN)
  noiseMs: 35.5,
  noiseBand: 11.6,     // slap bandpass centre, × the drum's pitch
  flamGuardMs: 68,     // a hit this soon after the previous drum is struck plain: body only, no slap, no blip (the slow-tempo ceiling)
  // ── speed (2026-12-02): a fast tap dissolved into mud: long low tails piling up, and the fixed guard stripping the
  //    transients that articulate them. Starting guesses for the ear, not lab-tuned yet.
  guardSlotFrac: 0.4,  // with a tapped beat the guard is this × the slot length…
  guardMinMs: 20,      // …clamped to [guardMinMs, flamGuardMs]
  maxOverlap: 4,       // a hit's decay (its ramp to −80 dB) is cut to maxOverlap / the sky's drum rate. The ramp is audible for
                       // about its first quarter (−20 dB), so 4 ≈ one audible tail at a time; slower than 8 hits/s it never binds
  minDecayMs: 40,      // …but never shorter than this (still a drum, not a click)
  rateWindowMs: 1000,  // the drum rate is the sky's hits over this window
  liftRateLo: 8,       // hits/s where the fold ceiling starts to rise…
  liftRateHi: 24,      // …and where it has risen an octave (each drum flips up one octave as the ceiling passes it)
  lpHarm: 32,          // mute filter at this × pitch; 32 = open (Avery left it open)
  lpDistance: 1,
  accent: 0.74,        // downbeat 1, beat .8, 8th .6, 16th .45, off-grid .35, scaled by this
});

// The body: Brass's row recipe (its harmonic-table tone), whatever the rail's VOICE — the lab was tuned on it.
export const DRUM_INSTRUMENT = 'warm';
// Lab mix: drums at 2 against tones at 0.7, through the row peak. Kept as the same ratio here.
const ROW_PEAK = 0.16;
export const DRUM_PEAK = ROW_PEAK * (2 / 0.7);
const SLAP_GAIN = 3;                 // the lab's slap burst sat 3× the body's peak before its level
const TONE_WINDOW = 15, FRAME_EDGE = 50;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

/** each tone's distance (¢) from its nearest chord tone when it lies in the drum band, else 0 (not a drum) */
export function drumDistances(index, rootCents, policy, band = DRUM_SOUND.band) {
  const inner = policy?.toleranceCents ?? TONE_WINDOW;   // the tone window: everything inside it is already a tone
  return Float32Array.from(index.tones, t => {
    const match = matchHarmonyTarget(t.cents, rootCents, policy);
    const d = match ? Math.abs(match.deviationCents) : 0;
    return d > inner && d <= band ? d : 0;
  });
}

/**
 * A star's drum hits for this chord: [{ tick, hits: [{ layer, rawRatio, rawFraction, dev, ownerKey }] }], tick-ascending. Every
 * onset strikes (a drum re-strikes a repeated ratio: the lab's "repeats" on). Two drum ratios on one layer at one tick
 * are arbitrated as the compiler arbitrates tones.
 */
export function drumEventsFromIndex(index, distances) {
  const mask = Uint8Array.from(distances, d => (d > 0 ? 1 : 0));
  if (!mask.some(Boolean)) return [];
  const hitOf = new Map(), events = [];
  for (const { tick, layer, tone } of maskedActions(index, mask)) {
    const key = layer * 65536 * 16 + tone;
    let hit = hitOf.get(key);
    if (!hit) {
      const t = index.tones[tone];
      // ownerKey: the rhythm this ratio comes from, so a bloomed star lights that node when the drum strikes
      hitOf.set(key, hit = Object.freeze({ layer: LAYER_NAMES[layer], rawRatio: t.rawRatio, rawFraction: t.rawFraction, dev: distances[tone], ownerKey: index.ownerOfFraction.get(t.fraction)?.key ?? null }));
    }
    const tail = events[events.length - 1];
    if (tail && tail.tick === tick) tail.hits.push(hit); else events.push({ tick, hits: [hit] });
  }
  return events;
}

/** 0..1: how far the sky's drum rate (hits/s) has lifted the fold ceiling — 0 at or below liftRateLo, 1 (an octave) at liftRateHi */
export function drumLift(rate, s = DRUM_SOUND) {
  if (!(rate > s.liftRateLo) || !(s.liftRateHi > s.liftRateLo)) return 0;
  return clamp(Math.log2(rate / s.liftRateLo) / Math.log2(s.liftRateHi / s.liftRateLo), 0, 1);
}

/** the flam guard (ms) for a tapped beat: guardSlotFrac × the slot, clamped to [guardMinMs, flamGuardMs]; no beat → flamGuardMs */
export function drumGuardMs(beat, s = DRUM_SOUND) {
  if (!(beat?.step > 0)) return s.flamGuardMs;
  return clamp(beat.step * 1000 * s.guardSlotFrac, Math.min(s.guardMinMs, s.flamGuardMs), s.flamGuardMs);
}

/**
 * one hit's sound from its pitch (Hz, the row register), layer and distance from its chord tone. `rate` is the sky's drum
 * rate (hits/s, the flam guard's): above liftRateLo the fold ceiling rises toward an octave, and the decay is cut to
 * maxOverlap / rate (never under minDecayMs). rate 0 is the lab sound exactly.
 */
export function drumHitSpec({ freq: rowFreq, layer = 'A', dev = TONE_WINDOW, rate = 0 }, s = DRUM_SOUND) {
  if (!(rowFreq > 0)) return null;
  let freq = rowFreq;
  const fold = Math.max(20, s.foldHz) * 2 ** drumLift(rate, s);
  while (freq > fold) freq /= 2;
  const i = Math.max(0, LAYER_NAMES.indexOf(layer));
  freq *= 2 ** Math.round(((i - 1.5) / 1.5) * s.layerSpread);
  const t = clamp((dev - TONE_WINDOW) / (FRAME_EDGE - TONE_WINDOW), 0, 1);
  const harm = s.lpHarm >= 32 ? Infinity : lerp(s.lpHarm, 1, t * s.lpDistance);
  const labDecay = lerp(s.decayNearMs, s.decayFarMs, t ** Math.max(0.05, s.curve)) / 1000;
  const overlapDecay = rate > 0 && s.maxOverlap > 0 ? Math.max(s.minDecayMs / 1000, s.maxOverlap / rate) : Infinity;
  return {
    freq,
    attack: Math.max(0.0005, s.attackMs / 1000),
    decay: Math.max(0.005, Math.min(labDecay, overlapDecay)),
    blipRatio: 2 ** (s.blipSemis / 12), blip: Math.max(0.002, s.blipMs / 1000),
    noise: s.noise, noiseSeconds: Math.max(0.001, s.noiseMs / 1000), noiseHz: freq * s.noiseBand,
    lpHz: Number.isFinite(harm) ? freq * harm : Infinity,
  };
}

/** accent from where a hit falls in the bar (beat = createAnchorGrid's) */
export function drumAccent(when, beat, amount = DRUM_SOUND.accent) {
  if (!beat || !(amount > 0)) return 1;
  const slot = Math.round((when - beat.origin) / beat.step);
  const on = Math.abs(when - beat.timeOf(slot)) <= Math.min(0.02, beat.step / 4) + 1e-9;
  const inBar = ((slot % beat.perBar) + beat.perBar) % beat.perBar;
  const weight = !on ? 0.35 : inBar === 0 ? 1 : inBar % beat.subdivision === 0 ? 0.8 : inBar % (beat.subdivision / 2) === 0 ? 0.6 : 0.45;
  return 1 - clamp(amount, 0, 1) * (1 - weight);
}

/**
 * The flam guard over the whole sky: remembers recent drum onsets and says whether one is a full strike. A hit within
 * the guard after the previous sounding drum (any star, any layer, the same instant included) is struck plain. Hits
 * are asked about in the order they are booked; one booked out of time order is measured against the nearest earlier.
 * strike(when, ms) takes the guard per hit (drumGuardMs of the tapped beat); rate(when) is the sky's drum hits/s over
 * the window before `when`, from the same memory.
 */
export function createFlamGuard(guardMs = DRUM_SOUND.flamGuardMs, keepSeconds = Math.max(1, DRUM_SOUND.rateWindowMs / 1000)) {
  let recent = [];
  return {
    strike(when, ms = guardMs) {
      let previous = -Infinity;
      for (const t of recent) if (t <= when && t > previous) previous = t;
      recent.push(when);
      if (recent.length > 64) recent = recent.filter(t => t > when - keepSeconds);
      return !(when - previous < Math.max(0, ms) / 1000);
    },
    rate(when, windowSeconds = DRUM_SOUND.rateWindowMs / 1000) {
      const w = Math.min(windowSeconds, keepSeconds);
      if (!(w > 0)) return 0;
      let n = 0;
      for (const t of recent) if (t <= when && t > when - w) n++;
      return n / w;
    },
    reset() { recent = []; },
  };
}

// ── Web Audio ─────────────────────────────────────────────────────────────────────────────────────────
const noiseCache = new WeakMap();
function noiseOf(ctx) {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * 0.5)), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noiseCache.set(ctx, buf);
  }
  return buf;
}
const waveCache = new WeakMap();
function waveOf(ctx, harmonics) {
  let byTable = waveCache.get(ctx);
  if (!byTable) waveCache.set(ctx, byTable = new Map());
  const key = harmonics.join(',');
  let wave = byTable.get(key);
  if (!wave) {
    const real = new Float32Array(harmonics.length + 1), imag = new Float32Array(harmonics.length + 1);
    harmonics.forEach((h, i) => { imag[i + 1] = h; });
    byTable.set(key, wave = ctx.createPeriodicWave(real, imag));
  }
  return wave;
}

/** cost (source nodes) of one hit: what the row player charges its voice budget */
export const drumCost = (plan, spec, full) => plan.components.length + (full && spec.noise > 0 ? 1 : 0);

/**
 * Render one hit into `destination`: the plan's oscillators (planVoice of the drum recipe at spec.freq) under a clipped
 * envelope, a skin blip and the hand slap on a full strike, the mute filter when it isn't open. Returns { end, cost,
 * onEnded(cb) }; every node is released when the last source ends.
 */
export function playNodeDrum({ ctx, destination, plan, spec, when, peak, full = true }) {
  const end = when + spec.attack + spec.decay;
  const amp = ctx.createGain(), nodes = [amp];
  amp.gain.setValueAtTime(0.0001, when);
  amp.gain.linearRampToValueAtTime(Math.max(0.0002, peak * plan.outputTrim), when + spec.attack);
  amp.gain.exponentialRampToValueAtTime(0.0001, end);
  amp.connect(destination);
  let head = amp;
  if (Number.isFinite(spec.lpHz)) {
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.9;
    lp.frequency.value = Math.min(spec.lpHz, ctx.sampleRate * 0.45);
    lp.connect(amp); head = lp; nodes.push(lp);
  }
  const sources = [];
  for (const c of plan.components) {
    const osc = ctx.createOscillator();
    if (c.wave === 'custom' && c.harmonics) osc.setPeriodicWave(waveOf(ctx, c.harmonics)); else osc.type = c.wave;
    if (full && spec.blipRatio > 1.0001) {
      osc.frequency.setValueAtTime(c.freq * spec.blipRatio, when);
      osc.frequency.exponentialRampToValueAtTime(c.freq, when + spec.blip);
    } else osc.frequency.setValueAtTime(c.freq, when);
    if (c.detuneCents) osc.detune.value = c.detuneCents;
    const g = ctx.createGain(); g.gain.value = c.level;
    osc.connect(g); g.connect(head); nodes.push(g);
    sources.push(osc);
  }
  if (full && spec.noise > 0) {
    const src = ctx.createBufferSource(); src.buffer = noiseOf(ctx);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.4;
    bp.frequency.value = Math.min(spec.noiseHz, ctx.sampleRate * 0.45);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(Math.max(0.0002, peak * spec.noise * SLAP_GAIN), when + 0.0008);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.0008 + spec.noiseSeconds);
    src.connect(bp); bp.connect(g); g.connect(destination); nodes.push(bp, g);
    sources.push(src);
  }
  let pending = sources.length, cb = null, done = false;
  const finish = () => {
    if (--pending > 0 || done) return;
    done = true;
    for (const n of nodes) { try { n.disconnect(); } catch { /* gone */ } }
    cb?.();
  };
  for (const s of sources) { s.onended = finish; s.start(when); s.stop(end + 0.03); }
  return { end, cost: sources.length, onEnded(fn) { cb = fn; if (done) fn(); } };
}

