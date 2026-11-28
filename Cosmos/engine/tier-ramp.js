// Cosmos/engine/tier-ramp.js — a QUALITY tier change, staged so the machine never takes it in one gulp.
//
// WHY (2026-11-27 field report): flying at Low, then tapping High, made the audio distort and stutter — and
// the same stutter turned up in OTHER apps' audio, then cleared. Before this, applyQuality pushed every
// budget in one instant: the row voices went equal-power → HRTF on every sounding star at once, the active
// field jumped 8 → 20 stars (twelve new filter/panner/gain chains + sixteen more row programs to compile),
// the two long rooms (5 s + 4 s convolvers) were rewired in, the muted engine unparked, the solver pool went
// 1 → 6 concurrent shards, the backing store went to DPR 2, the 30 fps cap lifted, and every open bloom was
// dropped to re-fetch at the wider range. That is a burst on EVERY core at once — the audio render thread,
// the main thread, six workers and the GPU — and when the whole machine saturates, the system's own audio
// deadlines (coreaudiod / the output device) slip for every app, not just this tab.
//
// THE RULE. Cheaper is always safe, dearer is taken a step at a time:
//   • every key that goes DOWN is applied in the first stage, at once (a downshift never waits);
//   • every key that goes UP climbs in small stages, audio first (the ear is what we must not hurt), one
//     stage per RAMP_STEP_MS, and a stage HOLDS while the main thread is visibly strained (smoothed frame gap
//     above RAMP_STRAIN_FRAME_MS) — up to RAMP_MAX_HOLD_MS, after which it goes ahead anyway. That hold is
//     not an adaptive step-down: the listener's tier is still the destination, it only arrives more slowly.
// The audio layer then smooths each stage on its own clock: a reverb swap crossfades (the old room rings
// out its tail, unwired afterwards) and the panning model migrates one quiet star at a time.
//
// PURE — no DOM, no engine, an injected clock — so it is headless-guardable (tests/assert-tier-ramp.mjs).

import { ROW_PANNING_ORDER, REVERB_ORDER } from './cosmos-quality.js';

export const RAMP_STEP_MS = 450;          // spacing between upward stages
export const RAMP_STRAIN_FRAME_MS = 60;   // smoothed frame gap (≈ <17 fps) above which the next stage waits
export const RAMP_MAX_HOLD_MS = 2500;     // …but never longer than this per stage
export const RAMP_ROW_STAR_STEP = 3;      // sounding row stars added per stage
export const RAMP_DPR_STEP = 0.5;         // backing-store DPR added per stage
export const RAMP_POOL_STEP = 1;          // concurrent solver shards added per stage
const FRAME_GAP_IGNORE_MS = 1000;         // a gap this long is a hidden tab / breakpoint, not strain

// How "dear" a value is, so up/down is one comparison for every key. Strings climb their ORDER tables;
// parkMutedEngine is cheaper when ON; numbers (Infinity included) are dearer when larger.
function cost(key, value) {
  if (key === 'rowPanning') return ROW_PANNING_ORDER.indexOf(value);
  if (key === 'reverb') return REVERB_ORDER.indexOf(value);
  if (key === 'parkMutedEngine') return value ? 0 : 1;
  return typeof value === 'number' ? value : NaN;
}
const BUDGET_KEY = key => key !== 'id' && key !== 'label';
const rises = (key, from, to) => cost(key, to[key]) > cost(key, from[key]);
const differs = (key, from, to) => from[key] !== to[key];
export const hasCut = (from, to) => Object.keys(to).some(key => BUDGET_KEY(key) && differs(key, from, to) && !rises(key, from, to));

// Stages from the tier bag that is APPLIED right now (which may itself be a mid-ramp stage) to the target bag.
// Every stage is a full tier bag carrying the target's id/label; the last one equals the target on every key.
export function planTierRamp(from, to) {
  if (!from || !to) return to ? [{ ...to }] : [];
  const keys = Object.keys(to).filter(BUDGET_KEY);
  const work = { ...from, id: to.id, label: to.label };
  const stages = [];
  let dirty = false;
  const push = () => { if (dirty) { stages.push({ ...work }); dirty = false; } };
  const take = key => { if (work[key] !== to[key]) { work[key] = to[key]; dirty = true; } };

  // 1. Every cut, and any key whose cost is not ordered (a changed non-budget value), at once.
  for (const key of keys) if (differs(key, work, to) && !rises(key, work, to)) take(key);
  // 2. Audio, the rooms and the panning model — the audio layer crossfades / migrates these itself.
  if (rises('reverb', work, to)) take('reverb');
  push();
  if (rises('rowPanning', work, to)) { take('rowPanning'); push(); }
  // 3. Sounding row stars, a few at a time, with the compiled-ahead set scaled alongside.
  if (rises('rowActiveStars', work, to)) {
    const a0 = work.rowActiveStars, a1 = to.rowActiveStars;
    const p0 = work.rowPrewarmStars ?? a0, p1 = to.rowPrewarmStars ?? a1;
    for (let a = a0 + RAMP_ROW_STAR_STEP; ; a += RAMP_ROW_STAR_STEP) {
      const active = Math.min(a, a1);
      const frac = (active - a0) / (a1 - a0);
      work.rowActiveStars = active;
      work.rowPrewarmStars = Math.max(active, Math.round(p0 + (p1 - p0) * frac));
      dirty = true; push();
      if (active >= a1) break;
    }
  }
  if (rises('rowPrewarmStars', work, to)) { take('rowPrewarmStars'); push(); }
  // 4. The muted engine wakes (silent at a MIX end, but real voices again).
  if (rises('parkMutedEngine', work, to)) { take('parkMutedEngine'); push(); }
  // 5. Drawing: the frame cap first, then the backing store in DPR steps.
  if (rises('maxFps', work, to)) { take('maxFps'); push(); }
  while (rises('dprCap', work, to)) {
    work.dprCap = Math.min(to.dprCap, work.dprCap + RAMP_DPR_STEP); dirty = true; push();
  }
  // 6. Solving: concurrent shards one at a time.
  while (rises('poolCap', work, to)) {
    work.poolCap = Math.min(to.poolCap, work.poolCap + RAMP_POOL_STEP); dirty = true; push();
  }
  // 7. Everything else that rises (reach, backlog, the bloom range re-fetch, compose budgets) last, together.
  for (const key of keys) take(key);
  push();
  return stages;
}

// The runner. apply(stage) is called synchronously for each stage; tick(nowMs) is called once per drawn frame.
export function createTierRamp({ apply, stepMs = RAMP_STEP_MS, strainFrameMs = RAMP_STRAIN_FRAME_MS, maxHoldMs = RAMP_MAX_HOLD_MS } = {}) {
  let applied = null, queue = [], nextAt = 0, heldSince = null, lastTickAt = null, frameGap = null;
  let stats = { started: 0, stages: 0, holds: 0 };
  const step = nowMs => {
    const stage = queue.shift();
    applied = stage;
    stats.stages++;
    heldSince = null;
    nextAt = nowMs + stepMs;
    apply(stage);
  };
  return {
    get applied() { return applied; },
    get pending() { return queue.length; },
    get frameGap() { return frameGap; },
    get stats() { return { ...stats }; },
    get busy() { return queue.length > 0; },
    // Snap straight to a tier with no staging — flight entry, where nothing is running yet.
    jump(target) { queue = [{ ...target }]; step(0); nextAt = 0; },
    // Begin a change to `target`. Cuts (and the audio swaps) land NOW; the rest waits on tick().
    // A start mid-ramp re-plans from the stage already applied, so reversing course never jumps.
    start(target, nowMs) {
      if (!applied) { this.jump(target); return; }
      queue = planTierRamp(applied, target);
      stats.started++;
      // A first stage with any cut lands at once; a purely dearer one keeps the spacing from the last stage
      // (so tapping the pills back and forth can't stack upward stages faster than RAMP_STEP_MS).
      if (queue.length && (hasCut(applied, queue[0]) || nowMs >= nextAt)) step(nowMs);
    },
    tick(nowMs) {
      if (lastTickAt !== null) {
        const gap = nowMs - lastTickAt;
        if (gap > 0 && gap < FRAME_GAP_IGNORE_MS) frameGap = frameGap === null ? gap : frameGap + 0.2 * (gap - frameGap);
      }
      lastTickAt = nowMs;
      if (!queue.length || nowMs < nextAt) return false;
      if (frameGap !== null && frameGap > strainFrameMs) {
        if (heldSince === null) { heldSince = nowMs; stats.holds++; }
        if (nowMs - heldSince < maxHoldMs) return false;
      }
      step(nowMs);
      return true;
    },
    // Apply every remaining stage now (teardown, tests).
    finish() { while (queue.length) step(0); },
  };
}
