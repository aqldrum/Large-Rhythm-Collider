// tap-destination.js — tapped periods in, a destination anywhere in the cube out. Pure.
//
// Fineness is picked in GRID space, not layer space. A layer cap cannot steer a trip: a few small layers always
// land in the corner by the origin, and the same cap on four coprime layers leaves the cube. So every scale of
// the taps is written out as layers, the ones whose LCM leaves the cube are dropped, and the rest are filed by
// how far out their grid sits (in cells: the Hilbert curve fills the cube outward from grid 0, so grid g lies
// about ∛g cells out). FINENESS then chooses the distance, and the best fit to the taps at that distance wins.
import { MAX_TRAVEL_GRID } from './travel-route.js';
import { directFactorRedundant, REAL_RHYTHM_MAX_RANGE } from './grid-core.js';
import { arrGcd, gcd } from './mn-core.js';
import { SIDE } from './hilbert.js';

export const TAP_MAX_ONSETS = 100000;   // = ROW_MAX_PLAYBACK_ONSETS: past it the rhythm's card cannot play, and a tapped trip should sound on arrival
const KEEP_PER_CELL = 3;       // best fits kept at each distance
const FIRST_WINDOW = 6;        // cells either side of the wanted distance, widened until something is there

const cellsOut = grid => Math.cbrt(grid);
const boundedLcm = layers => { let m = 1; for (const v of layers) { m = m / gcd(m, v) * v; if (m > MAX_TRAVEL_GRID) return Infinity; } return m; };

// Every rhythm the periods can be read as, best few per distance: [{ layers, grid, cells, error }].
// `error` is the worst layer's relative timing error. All the periods stay separate layers.
export function tapLadder(periodsSec) {
  const periods = [...new Set(periodsSec.filter(x => x > 0 && Number.isFinite(x)))].sort((a, b) => a - b).slice(0, 4);
  if (periods.length < 2) return [];
  const slow = periods[periods.length - 1], faster = periods.slice(0, -1);
  if (slow / periods[0] > REAL_RHYTHM_MAX_RANGE) return [];
  const best = new Map(), seen = new Set();
  const offer = (layers, n) => {
    const error = Math.max(...faster.map((tau, j) => Math.abs(layers[j] / n * (tau / slow) - 1)));
    // Faster taps must stay the faster layer: a swapped pair is a different rhythm under this one's name.
    if (layers.some((v, i) => i && v >= layers[i - 1])) return;
    const common = arrGcd(layers), sorted = common > 1 ? layers.map(v => v / common) : layers;
    if (sorted[sorted.length - 1] < 2 || sorted.reduce((sum, v) => sum + v, 0) > TAP_MAX_ONSETS) return;
    const grid = boundedLcm(sorted);
    if (grid === Infinity || sorted[0] / sorted[sorted.length - 1] > REAL_RHYTHM_MAX_RANGE || directFactorRedundant(sorted)) return;
    const key = sorted.join(':'); if (seen.has(key)) return;
    const cell = Math.round(cellsOut(grid)), list = best.get(cell) || [];
    if (list.length === KEEP_PER_CELL && error >= list[KEEP_PER_CELL - 1].error) return;
    seen.add(key);
    list.push({ layers: sorted, grid, cells: cellsOut(grid), error });
    list.sort((a, b) => a.error - b.error); if (list.length > KEEP_PER_CELL) list.pop();
    best.set(cell, list);
  };
  for (let n = 2; ; n++) {
    const raw = faster.map(tau => n * slow / tau);
    if (raw[0] > TAP_MAX_ONSETS) break;
    // One step either side of the rounding: rarely a worse fit to hand-played taps, and it multiplies the grids on offer.
    const walk = (j, layers) => {
      if (j === raw.length) { offer([...layers, n], n); return; }
      const near = Math.round(raw[j]);
      for (let d = -1; d <= 1; d++) if (near + d >= 2) walk(j + 1, [...layers, near + d]);
    };
    walk(0, []);
  }
  return [...best.values()].flat().sort((a, b) => a.grid - b.grid);
}

// fineness 0..1 → the ladder's best fit that far out from the origin (1 = the far wall).
export function pickTapDestination(ladder, fineness) {
  if (!ladder?.length) return null;
  const target = Math.max(0, Math.min(1, fineness)) * SIDE;
  for (let window = FIRST_WINDOW; ; window *= 1.6) {
    let found = null;
    for (const rung of ladder) if (Math.abs(rung.cells - target) <= window && (!found || rung.error < found.error)) found = rung;
    if (found) return found;
  }
}
