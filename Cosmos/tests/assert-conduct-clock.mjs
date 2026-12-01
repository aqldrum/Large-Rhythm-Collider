// assert-conduct-clock.mjs — tap tempo, the anchor grid, the rate latch, and the sky asked for one anchor.
import { createAnchorGrid, createRateLatch, createTapTempo } from '../conduct/tempo-clock.js';
import { expectedFill, queryAnchor } from '../conduct/anchor-query.js';
import { buildOnsetIndex, maskedActions, referenceDensity, soundedAttacks, toneMask } from '../conduct/onset-index.js';
import { gridRatioOwnerSolve } from '../engine/grid-core.js';
import { compileGridAudioProgram, selectedOwnerFractions } from '../audio/cosmos-grid-audio-core.js';
import { normalizeHarmonyPolicy } from '../audio/harmony-policy.js';
import { onsetRateToTickRate, skyOnsetTicks } from '../audio/cosmos-audio.js';
import { conductFrame } from '../conduct/chord-collector.js';

let PASS = true;
const check = (label, ok, detail = '') => { if (!ok) PASS = false; console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`); };
console.log('═══ CONDUCTOR CLOCK — assertions ═══');
const rng = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const gauss = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const run = (tt, times) => { let out = null; for (const t of times) out = tt.tap(t); return out; };

console.log('\n  Tap tempo');
{
  const tt = createTapTempo();
  check('three taps say nothing, the fourth gives the beat', run(tt, [10, 10.5, 11]) === null && Math.abs(tt.tap(11.5).period - 0.5) < 1e-9);
  const f = tt.tap(12); check('the first tap is the downbeat', Math.abs(f.origin - 10) < 1e-9 && f.taps === 5 && f.spread < 1e-9);
  const missed = createTapTempo(); check('one missed beat is bridged', Math.abs(run(missed, [0, 0.5, 1, 2, 2.5]).period - 0.5) < 1e-9);
  const fresh = createTapTempo(); run(fresh, [0, 0.5, 1, 1.5]);
  check('a new tempo starts over instead of averaging', run(fresh, [1.85, 2.2, 2.55]) !== null && Math.abs(fresh.tap(2.9).period - 0.35) < 1e-9);
  const pause = createTapTempo(); run(pause, [0, 0.5, 1, 1.5]);
  check('a pause starts a new run, from the tap after it', run(pause, [8, 8.5, 9]) === null && Math.abs(pause.tap(9.5).origin - 8) < 1e-9);
  const b = createTapTempo(); check('a bounce is ignored', Math.abs(run(b, [0, 0.02, 0.5, 1, 1.03, 1.5]).period - 0.5) < 1e-9);
  check('nonsense is ignored', createTapTempo().tap(NaN) === null);
  const r = rng(3); let worst4 = 0, worst8 = 0, lost = 0;
  for (let k = 0; k < 300; k++) { const p = 0.4 + 0.5 * r(), t = createTapTempo(); let at4 = null, out = null; for (let i = 0; i < 8; i++) { out = t.tap(100 + i * p + 0.012 * gauss(r)); if (i === 3) at4 = out; } if (!at4 || !out) { lost++; continue; } worst4 = Math.max(worst4, Math.abs(at4.period / p - 1)); worst8 = Math.max(worst8, Math.abs(out.period / p - 1)); }
  check('300 hands at 12 ms jitter: none dropped, eight taps hold the beat within 1.5 %', lost === 0 && worst8 < 0.015, `worst after 4 taps ${(100 * worst4).toFixed(1)} %, after 8 ${(100 * worst8).toFixed(1)} %`);
}

console.log('\n  Anchors');
{
  const g = createAnchorGrid({ period: 0.5, origin: 10 });
  check('sixteenths of a beat, four beats a bar, slot 0 on the origin', g.step === 0.125 && g.perBar === 16 && g.describe(0).downbeat && g.describe(16).bar === 1 && g.describe(17).slotInBar === 1 && g.describe(4).beat && !g.describe(5).beat);
  check('slots before the origin count on backwards', g.describe(-1).bar === -1 && g.describe(-1).slotInBar === 15 && g.describe(-16).downbeat);
  check('nearest and slotAt', g.nearest(10.13).slot === 1 && g.slotAt(10.1249) === 0 && g.slotAt(10.125) === 1);
  const r = rng(9), odd = createAnchorGrid({ period: 60 / 97.3, origin: 3.217, subdivision: 3, beatsPerBar: 7 }); const got = []; let last = -1, t = 3.217;
  while (got.length < 5000) { t += 0.4 * r(); for (const a of odd.slotsUntil(last, t)) { got.push(a.slot); last = a.slot; } }
  check('booked in windows of any size, every slot comes out exactly once, in order', got.every((s, i) => s === i));
  check('slotAt agrees with timeOf at 5000 slot times exactly', got.every(s => odd.slotAt(odd.timeOf(s)) === s));
  check('a seven-beat bar in triplets has 21 slots', odd.perBar === 21 && odd.describe(21).downbeat);
  check('a stalled clock cannot flood', odd.slotsUntil(-1, 1e9).length === 4096);
  check('bad input is refused', [{ period: 0 }, { period: 1, origin: NaN }, { period: 1, subdivision: 2.5 }].every(o => { try { createAnchorGrid(o); return false; } catch { return true; } }));
}

console.log('\n  The rate latch');
{
  const L = createRateLatch();
  check('unlocked it is SPEED\'s law, number for number', L.propose(400) === 400 && L.rate === 400 && !L.locked && L.field(3) === null && L.downbeat() === null && L.scale(2) === null);
  L.lock(400, 0.05);
  check('locked, a chord\'s new rate is heard and not used', L.propose(981) === 400 && L.rate === 400 && L.locked);
  check('SPEED turned: the held rate moves by the same factor, at once', L.scale(2) === 800 && L.rate === 800);
  check('a small change of sky waits for nothing', L.field(0.0515) === null && L.downbeat() === null && L.rate === 800);
  check('a real one waits for the downbeat', L.field(0.1) === 400 && L.rate === 800 && L.pending === 400);
  check('…turning SPEED meanwhile moves what is waiting too', L.scale(0.5) === 400 && L.pending === 200);
  check('…and is taken there, once', L.downbeat() === 200 && L.rate === 200 && L.downbeat() === null);
  check('the new sky is the new reference', L.field(0.1) === null);
  check('flying away and back before the bar cancels it', L.field(0.3) !== null && L.field(0.1) === null && L.downbeat() === null && L.rate === 200);
  check('letting go returns to the law', L.unlock() === 981 && L.rate === 981 && !L.locked);
  const z = createRateLatch(); z.lock(500, 0);
  check('locked over an empty sky, the first field read is the reference, not a change', z.field(0.2) === null && z.field(0.1) === 1000 && z.rate === 500);
  const c = createRateLatch({ min: 1, max: 8000 }); c.lock(7000, 0.1);
  check('SPEED turned past the clamp and back returns to where it was', (() => { const d = createRateLatch(); d.lock(7000, 0.1); return d.scale(4) === 8000 && d.scale(0.25) === 7000; })());
  check('the engine\'s clamp holds everywhere', c.scale(4) === 8000 && c.field(0.0001) === null && createRateLatch().lock(0, 1) === null);
}

console.log('\n  The sky at one anchor, against the real rate law');
{
  const solves = [5004, 5030, 5032, 5040, 5044, 5048, 5049, 5050].map(g => gridRatioOwnerSolve(g));
  const { rootCents, targets } = conductFrame({ pcs: [0, 4, 7, 11], bassPc: 0 }), policy = normalizeHarmonyPolicy({ chordTargets: targets, toleranceCents: 15 });
  const programs = solves.map(s => compileGridAudioProgram({ grid: s.grid, ratioOwners: s.ratioOwners, selectedFractions: selectedOwnerFractions(s.ratioOwners, rootCents, policy, 15), selectionKey: 'x' }));
  const stars = solves.map(s => { const index = buildOnsetIndex(s); return { id: s.grid, index, mask: toneMask(index, rootCents, policy) }; });
  const gapFromIndex = 1 / stars.reduce((d, s) => d + soundedAttacks(s.index, s.mask, true) / s.index.grid, 0);
  check('the index gives SPEED\'s law its number with no program compiled', Math.abs(gapFromIndex / skyOnsetTicks(programs, true) - 1) < 1e-12);
  const fills = [];
  for (const speed of [8, 32, 64]) {
    const { ticksPerSec } = onsetRateToTickRate(speed, gapFromIndex), grid = createAnchorGrid({ period: 60 / 112, origin: 100.037 }), opts = { transportStart: 100, ticksPerSec, delta: 0.02 };
    let hit = 0, n = 0, bad = 0, notes = 0, last = -1;
    for (const a of grid.slotsUntil(-1, 220)) { n++; const got = queryAnchor(stars, a.time, opts); notes += got.length; if (got.length) hit++; last = a.slot;
      if (got.some((o, i) => Math.abs(o.offset) > 0.02 + 1e-9 || Math.abs(o.when - a.time - o.offset) > 1e-9 || (i && Math.abs(got[i - 1].offset) > Math.abs(o.offset) + 1e-12))) bad++; }
    fills.push({ speed, fill: hit / n, law: expectedFill(speed, 0.02), bad, per: notes / n });
  }
  check('every onset returned is within the window, at its own time, nearest first', fills.every(f => f.bad === 0));
  check('more SPEED fills more anchors, and never much past what chance allows', fills.every((f, i) => (i === 0 || f.fill > fills[i - 1].fill) && f.fill < f.law + 0.1), fills.map(f => `${f.speed}: ${(100 * f.fill).toFixed(0)} % (random ${(100 * f.law).toFixed(0)} %)`).join(', '));
  check('the same anchor asked twice gives the same notes', JSON.stringify(queryAnchor(stars, 133.3, { transportStart: 100, ticksPerSec: 700 }).map(o => [o.id, o.tick, o.tone])) === JSON.stringify(queryAnchor(stars, 133.3, { transportStart: 100, ticksPerSec: 700 }).map(o => [o.id, o.tick, o.tone])));
  check('star order cannot change which notes come back', (() => { const k = s => queryAnchor(s, 133.3, { transportStart: 100, ticksPerSec: 700 }).map(o => `${o.id}:${o.tick}:${o.layer}`).sort().join(); return k(stars) === k([...stars].reverse()); })());
  check('before the transport, or without a rate, there is nothing', queryAnchor(stars, 99, { transportStart: 100, ticksPerSec: 700 }).length === 0 && queryAnchor(stars, 133, { transportStart: 100, ticksPerSec: 0 }).length === 0 && queryAnchor([], 133, { transportStart: 100, ticksPerSec: 9 }).length === 0);
  check('the latch\'s reference does not move with the chord', stars.every(s => referenceDensity(s.index) === s.index.tick.length / s.index.grid) && maskedActions(stars[3].index, stars[3].mask).length > 0);
}
console.log(PASS ? '\nALL PASS' : '\nFAILURES');
process.exit(PASS ? 0 : 1);
