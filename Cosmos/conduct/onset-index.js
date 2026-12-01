// onset-index.js — one star's onsets, independent of any chord (Conductor, 2026-12-01; plan in Cosmos/docs/).
// PURE: no DOM, no Worker, no WebAudio, no clock. Runs on the page, in a worker and in Node.
//
// compileGridAudioProgram redoes a star's whole structural solve for every chord and then keeps that chord's onsets.
// The structural cull never looks at the selection, so the work is done once here and a chord becomes a mask over
// the star's tones. maskedActions(index, mask) is the compiler's answer, action for action
// (tests/assert-onset-index.mjs holds the two equal).
//
// Literal 1/1 is 85–95 % of a whole field's onsets (four fields of 20 stars; a single star runs from 0 to 100 %, half of
// them over 80 %) and almost all of it is silent repeat-holds, so it sits apart in `unison` and the live query never
// scans it. Its octaves (2/1, 4/1 …) are ordinary tones.
import { applyCull2, compositeTape } from '../audio/cull2-audio-core.js?v=7';
import { matchHarmonyTarget, wrapOctaveCents } from '../audio/harmony-policy.js';

export const LAYER_NAMES = Object.freeze(['A', 'B', 'C', 'D']);
export const UNISON = '1/1';
const MAX_GRID = 2 ** 32 - 1;   // ticks are Uint32; the Hilbert cube ends at 2^24

const pickOf = T => (T > 65535 ? Uint32Array : Uint16Array);

/**
 * { grid, ratioOwners } (a solved star) → its index:
 *   tones    the distinct raw ratios, in ARBITRATION ORDER: lower register first, then the fraction's spelling. A tone
 *            id is therefore also its tie-break rank. { rawFraction, rawRatio, foldedRatio, fraction, cents }
 *   owners   the representative rhythms { key, layers } (a sounding note lights its own bloom node)
 *   ownerOfFraction   folded ratio → its rhythm
 *   tick, layer, tone, owner   parallel typed arrays, sorted by tick, then layer, then tone; no literal 1/1
 *   unison   { tick, layer, owner }: the literal 1/1 onsets, sorted the same way
 */
export function buildOnsetIndex({ grid, ratioOwners } = {}) {
  if (!Number.isSafeInteger(grid) || grid < 2 || grid > MAX_GRID) throw new Error('A valid grid is required.');
  if (!Array.isArray(ratioOwners) || !ratioOwners.length) throw new Error(`Grid ${grid} has no finalized ratio owners.`);

  const rhythms = new Map();
  for (const o of ratioOwners) {
    let r = rhythms.get(o.key);
    if (!r) rhythms.set(o.key, r = { key: o.key, layers: o.layers, owned: new Map() });
    r.owned.set(o.fraction, o.cents);
  }
  const owners = [...rhythms.values()].sort((a, b) => a.key.localeCompare(b.key));

  const toneId = new Map(), found = [];
  const T = [], Y = [], N = [], O = [];
  owners.forEach((rhythm, ownerId) => {
    const tape = compositeTape(rhythm.layers);
    if (tape.grid !== grid) throw new Error(`Rhythm ${rhythm.key} resolved to grid ${tape.grid}, expected ${grid}.`);
    const { baseKeep } = applyCull2(tape.events), keep = [...baseKeep];
    for (const e of tape.events) if (e.tick < grid / 2 && baseKeep[e.index]) keep[e.mirrorIndex] = true;   // palindrome reflection
    for (const e of tape.events) {
      if (!keep[e.index] || !rhythm.owned.has(e.fraction)) continue;
      let id = toneId.get(e.rawFraction);
      if (id === undefined) {
        toneId.set(e.rawFraction, id = found.length);
        // the OWNER's cents, not the event's: it is what selectedOwnerFractions matches a chord against
        found.push({ rawFraction: e.rawFraction, rawRatio: e.rawRatio, foldedRatio: e.foldedRatio, fraction: e.fraction, cents: rhythm.owned.get(e.fraction) });
      }
      for (const name of e.owners) { T.push(e.tick); Y.push(LAYER_NAMES.indexOf(name)); N.push(id); O.push(ownerId); }
    }
  });

  const rank = found.map((_, i) => i).sort((a, b) => found[a].rawRatio - found[b].rawRatio || found[a].rawFraction.localeCompare(found[b].rawFraction));
  const rankOf = []; rank.forEach((old, id) => { rankOf[old] = id; });
  const tones = rank.map(old => Object.freeze(found[old]));
  const unisonId = tones.findIndex(t => t.rawFraction === UNISON);

  const order = T.map((_, i) => i).sort((a, b) => T[a] - T[b] || Y[a] - Y[b] || rankOf[N[a]] - rankOf[N[b]] || O[a] - O[b]);
  const part = keepRow => {
    const rows = order.filter(keepRow), n = rows.length;
    const out = { tick: new Uint32Array(n), layer: new Uint8Array(n), owner: new (pickOf(owners.length))(n), tone: new (pickOf(tones.length))(n) };
    rows.forEach((i, j) => { out.tick[j] = T[i]; out.layer[j] = Y[i]; out.owner[j] = O[i]; out.tone[j] = rankOf[N[i]]; });
    return out;
  };
  const scan = part(i => rankOf[N[i]] !== unisonId), uni = part(i => rankOf[N[i]] === unisonId);
  const ownerList = owners.map(({ key, layers }) => ({ key, layers }));
  return {
    grid, tones, unisonId,
    owners: ownerList,
    ownerOfFraction: new Map(owners.flatMap((o, i) => [...o.owned.keys()].map(f => [f, ownerList[i]]))),
    tick: scan.tick, layer: scan.layer, tone: scan.tone, owner: scan.owner,
    unison: { tick: uni.tick, layer: uni.layer, owner: uni.owner },
  };
}

/** the buffers a worker hands over without copying */
export function onsetIndexTransferables(index) {
  const u = index.unison;
  return [index.tick, index.layer, index.tone, index.owner, u.tick, u.layer, u.owner].map(a => a.buffer);
}

/** a chord as a mask: 1 for each tone whose ratio a harmony policy selects at this root */
export function toneMask(index, rootCents, policy) {
  return Uint8Array.from(index.tones, t => (matchHarmonyTarget(t.cents, rootCents, policy)?.selected ? 1 : 0));
}

/** the same from the fractions themselves (selectedOwnerFractions' list) */
export function toneMaskFromFractions(index, fractions) {
  const set = new Set(fractions);
  return Uint8Array.from(index.tones, t => (set.has(t.fraction) ? 1 : 0));
}

// One (tick, layer) group → its winning row: most rhythms behind it, then the lowest tone id. Rows of a group are
// sorted by tone, so equal tones are adjacent. `from`/`to` bound the group in the scanned arrays; −1 = all masked out.
function winnerRow(index, mask, from, to) {
  let best = -1, bestSupport = 0;
  for (let i = from; i < to;) {
    const tone = index.tone[i];
    let j = i + 1;
    while (j < to && index.tone[j] === tone) j++;
    if (mask[tone] && j - i > bestSupport) { best = i; bestSupport = j - i; }
    i = j;
  }
  return { row: best, support: bestSupport };
}

/**
 * Every action the compiler would emit for this chord, in order: [{ tick, layer (0–3), tone }]. Includes literal 1/1
 * when the chord has it. `repeat-hold`s are included too, as they are in a program's events.
 */
export function maskedActions(index, mask) {
  const { tick, layer, unison: u } = index, n = tick.length, m = u.tick.length;
  const uniOn = index.unisonId >= 0 && mask[index.unisonId] === 1, out = [];
  let i = 0, k = uniOn ? 0 : m;
  while (i < n || k < m) {
    const takeScan = i < n && (k >= m || tick[i] < u.tick[k] || (tick[i] === u.tick[k] && layer[i] <= u.layer[k]));
    const at = takeScan ? tick[i] : u.tick[k], ly = takeScan ? layer[i] : u.layer[k];
    let j = i; while (j < n && tick[j] === at && layer[j] === ly) j++;
    let q = k; while (q < m && u.tick[q] === at && u.layer[q] === ly) q++;
    const { row, support } = winnerRow(index, mask, i, j);
    let tone = row >= 0 ? index.tone[row] : -1;
    // 1/1 is the slowest pulse, the lowest raw ratio there is: it takes every tie
    if (q > k && (tone < 0 || q - k > support || (q - k === support && index.unisonId < tone))) tone = index.unisonId;
    if (tone >= 0) out.push({ tick: at, layer: ly, tone });
    i = j; k = q;
  }
  return out;
}

/** attacks a cycle that SOUND under the row scheduler's hold rule (soundedAttacksPerCycle, without a program) */
export function soundedAttacks(index, mask, withFundamental = true) {
  const held = [-1, -1, -1, -1];
  let attacks = 0, last = -1;
  for (const a of maskedActions(index, mask)) {
    if (!withFundamental && a.tone === index.unisonId) continue;
    if (held[a.layer] === a.tone) continue;
    held[a.layer] = a.tone;
    if (a.tick !== last) { attacks++; last = a.tick; }
  }
  return attacks;
}

/** Non-1/1 onsets per tick, whatever the chord: what a rate latch compares when the sky around the player changes. */
export const referenceDensity = index => index.tick.length / index.grid;

const lowerBound = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; } return lo; };

/**
 * The chord's onsets within ±halfTicks of an absolute tick, the star looping on its grid: [{ tick (absolute), offset
 * (tick − center), layer, tone, owner }], nearest first (the earlier one on a tie). Literal 1/1 is never among them.
 * Two pitches on one layer at one tick are arbitrated as the compiler does. `limit` bounds the answer, not the search.
 */
export function onsetsNear(index, mask, centerTick, halfTicks, { limit = Infinity } = {}) {
  const out = [], n = index.tick.length, G = index.grid;
  if (!n || !(halfTicks >= 0) || !Number.isFinite(centerTick)) return out;
  const from = Math.max(0, centerTick - halfTicks), end = centerTick + halfTicks;   // the transport starts at tick 0
  for (let cycle = Math.floor(from / G); cycle * G <= end; cycle++) {
    const base = cycle * G, stop = end - base;
    for (let i = lowerBound(index.tick, from - base); i < n && index.tick[i] <= stop;) {
      let j = i + 1;
      while (j < n && index.tick[j] === index.tick[i] && index.layer[j] === index.layer[i]) j++;
      const { row } = winnerRow(index, mask, i, j);
      if (row >= 0) {
        const tick = base + index.tick[row];
        out.push({ tick, offset: tick - centerTick, layer: index.layer[row], tone: index.tone[row], owner: index.owner[row] });
      }
      i = j;
    }
  }
  out.sort((a, b) => Math.abs(a.offset) - Math.abs(b.offset) || a.tick - b.tick || a.layer - b.layer);
  return out.length > limit ? out.slice(0, limit) : out;
}

/** cents of a tone above 1/1, folded to the octave (for callers naming or spelling it) */
export const toneCents = (index, tone) => wrapOctaveCents(index.tones[tone].cents);
