// anchor-query.js — what the whole sky has at one anchor (Conductor, 2026-12-01). PURE.
// The anchor is a wall time; the stars share one universal tick (transportStart, ticksPerSec), so the window is the same
// number of ticks on every star, and SPEED is what sets how many onsets fall in it.
import { onsetsNear } from './onset-index.js';

/**
 * stars [{ id, index, mask }] → the chord's onsets within ±delta seconds of `time`, nearest first:
 * [{ id, index, tick, when (the onset's OWN time), offset (seconds from the anchor), layer, tone, owner }].
 * The onset is never moved here: gating (sound at `when`) or snapping (sound at `time`) is the caller's.
 */
export function queryAnchor(stars, time, { transportStart, ticksPerSec, delta = 0.02, limit = Infinity } = {}) {
  const out = [];
  if (!(ticksPerSec > 0) || !Number.isFinite(time) || !Number.isFinite(transportStart)) return out;
  const center = (time - transportStart) * ticksPerSec, half = delta * ticksPerSec;
  if (center + half < 0) return out;
  for (const { id, index, mask } of stars || []) for (const o of onsetsNear(index, mask, center, half)) {
    const when = transportStart + o.tick / ticksPerSec;
    out.push({ id, index, tick: o.tick, when, offset: when - time, layer: o.layer, tone: o.tone, owner: o.owner });
  }
  const order = new Map((stars || []).map((s, i) => [s.id, i]));
  out.sort((a, b) => Math.abs(a.offset) - Math.abs(b.offset) || a.when - b.when || order.get(a.id) - order.get(b.id) || a.layer - b.layer);
  return out.length > limit ? out.slice(0, limit) : out;
}

/** the share of anchors a sky of N in-chord notes/s fills within ±delta, if its notes fell at random: 1 − e^(−2δN) */
export const expectedFill = (notesPerSec, delta) => 1 - Math.exp(-2 * Math.max(0, delta) * Math.max(0, notesPerSec));
