// rhythm-gate.js — which of the sky's notes a locked groove lets through, and how loud (Conductor RHYTHM). PURE.
// RULED (Avery, 2026-12-01): anchors CHOOSE, they never move a note. A note within ±delta of an anchor sounds at its own
// tick; GRIP decides what happens to the rest: 0 = today's rubato, 1 = only on-anchor notes sound. Because nothing moves,
// the gate is a function of a note's own time, asked by the row scheduler as it books each attack.
//
// Literal 1/1 never fills an anchor: it is most of a field's onsets and a groove made of it would be a drone. It is
// treated as off-anchor wherever it falls. Its octaves are ordinary tones.
export const ANCHOR_DELTA = 0.02;     // seconds either side of an anchor
const LEVEL_FLOOR = 0.02;             // quieter than this costs a voice and is not heard, so it is not booked

/** how far from an anchor counts as on it: ±20 ms, but never more than a quarter of the slot either side */
export const anchorDelta = (step, delta = ANCHOR_DELTA) => Math.min(delta, step / 4);

/** an off-anchor note's level (amplitude) at a GRIP: 1 at 0, −12 dB half way, 0 (not booked) near 1 */
export function offAnchorLevel(grip) {
  const g = Math.max(0, Math.min(1, Number(grip) || 0)), level = (1 - g) ** 2;
  return level < LEVEL_FLOOR ? 0 : level;
}

/** beat (createAnchorGrid's) + grip → (when, rawFraction) → level 0–1; null when it would pass everything */
export function createRhythmGate(beat, grip) {
  const off = offAnchorLevel(grip);
  if (!beat || off === 1) return null;
  const { origin, step } = beat, delta = anchorDelta(step) + 1e-9;
  return (when, rawFraction) => {
    if (rawFraction === '1/1') return off;
    const x = (when - origin) / step;
    return Math.abs(x - Math.round(x)) * step <= delta ? 1 : off;
  };
}
