// assert-lead-rank.mjs — `leadRank` (harmony.js, compose.js; 2026-11-24): the k-th mined lead a phrase instead of the cheapest.
// Asked by Avery for the Overworld's precinct songs (several whole-cycle Songs a building, one a precinct, each its own melody).
//   • absent, and 0, are Compose exactly as before: the spec equal, but for the input and the decision naming the asked 0
//   • k = 1 gives a lead whose notes differ from the cheapest's on every tone-rich rhythm here; ranks 2 and 3 are new
//     on most (settling may steer two ranks onto one melody: 8:7:6:5's rank 2 repeats one; a caller skips repeats)
//   • the decision is recorded only when asked; spec.input.overrides keeps it
//   • a bad value throws; a pinned lead (a MIDI target) is untouched by it (nothing is mined)
//   • the trace records the rank taken: a first-pass lead event's rank is k (or the last line, when fewer were mined), its
//     keptId that line, and `cheapest` the line it passed over; with leadRank absent the event has neither field
//   node Composer/tests/assert-lead-rank.mjs
import { compose } from '../core/compose.js';
import { MAX_LEAD_RANK } from '../core/harmony.js';

let PASS = true, checks = 0;
const check = (label, ok, detail = '') => { checks++; if (!ok) PASS = false; console.log(`  ${ok ? '✓' : '✗'} ${label}${detail && !ok ? ` — ${detail}` : ''}`); };
const RICH = [[8, 7, 6, 5], [19, 17, 16, 15], [41, 42, 43], [104, 72, 27], [40, 33, 24, 16], [63, 45, 40, 36]];
const T = 30;
const lead = (s) => s.parts.find((p) => p.id === 'lead').notes.map((n) => `${n.tick}@${n.pitch ?? n.hz}`).join(',');
const strip = (s) => { const x = JSON.parse(JSON.stringify(s)); delete x.input; x.decisions = x.decisions.filter((d) => d.what !== 'leadRank'); return JSON.stringify(x); };

console.log('═══ COMPOSER — leadRank: the k-th mined lead ═══');
{
  let same = 0, n = 0, bad = [];
  for (const L of RICH) for (const seed of [1, 3]) {
    const a = compose(L, T, { seed }), b = compose(L, T, { seed, overrides: { leadRank: 0 } });
    n++; if (!a.refused && strip(a) === strip(b) && !a.decisions.some((d) => d.what === 'leadRank') && b.decisions.some((d) => d.what === 'leadRank')) same++; else bad.push(L.join(':'));
  }
  check(`absent ≡ 0: ${same}/${n} specs equal (but the input and the asked decision)`, same === n, bad.join('; '));
}
{
  let k1 = 0, later = 0, nLater = 0, kept = 0, chordsMoved = 0, bad = [];
  for (const L of RICH) {
    const a = compose(L, T, { seed: 1 }), seen = new Set([lead(a)]);
    for (const k of [1, 2, 3]) {
      const b = compose(L, T, { seed: 1, overrides: { leadRank: k } });
      if (b.refused) { bad.push(`${L.join(':')} k${k} refused`); continue; }
      const fresh = !seen.has(lead(b)); seen.add(lead(b));
      if (k === 1) { if (fresh) k1++; else bad.push(`${L.join(':')} k1 repeats`); } else { nLater++; if (fresh) later++; }
      if (JSON.stringify(b.chords) !== JSON.stringify(a.chords)) chordsMoved++;
      if (b.input.overrides.leadRank === k) kept++;
    }
  }
  check(`k = 1 on ${RICH.length} rhythms: ${k1}/${RICH.length} leads new`, k1 === RICH.length, bad.join('; '));
  check(`k = 2, 3: ${later}/${nLater} leads new (most; settling may repeat one)`, later >= nLater - 2);
  check(`spec.input.overrides keeps leadRank: ${kept}/${3 * RICH.length}`, kept === 3 * RICH.length);
  console.log(`  · the chords changed with the lead in ${chordsMoved}/${3 * RICH.length}`);
}
{
  const thrown = [-1, 1.5, MAX_LEAD_RANK + 1, '2'].map((v) => { try { compose([8, 7, 6, 5], T, { overrides: { leadRank: v } }); return false; } catch (e) { return /leadRank must be an integer/.test(e.message); } });
  check(`bad values throw (−1, 1.5, ${MAX_LEAD_RANK + 1}, '2'): ${thrown.filter(Boolean).length}/4`, thrown.every(Boolean));
  const big = compose([8, 7, 6, 5], T, { overrides: { leadRank: MAX_LEAD_RANK } });
  check(`leadRank ${MAX_LEAD_RANK} (past the lines mined) composes: the last line a phrase mined`, !big.refused && big.parts.find((p) => p.id === 'lead').notes.length > 0);
}
{
  const a = compose([19, 17, 16, 15], T, { seed: 1, trace: true }), b = compose([19, 17, 16, 15], T, { seed: 1, trace: true, overrides: { leadRank: 2 } });
  const first = (s) => s.trace.events.filter((e) => e.kind === 'lead' && e.stage === 'pass1' && !e.skipped);
  const fa = first(a), fb = first(b);
  check(`the trace without leadRank has no rank field: ${fa.filter((e) => !('rank' in e) && !('cheapest' in e)).length}/${fa.length}`, fa.length > 0 && fa.every((e) => !('rank' in e) && !('cheapest' in e)));
  check(`under leadRank 2 each first-pass event took rank 2 (or its last line): ${fb.filter((e) => e.rank === Math.min(2, e.tested - 1) && e.keptId && e.cheapest && e.cheapest.id !== e.mined.id).length}/${fb.length}`,
    fb.length === fa.length && fb.every((e) => e.rank === Math.min(2, e.tested - 1) && e.cheapest && (e.rank === 0 || e.cheapest.id !== e.mined.id)));
  check('the cheapest line it passed over is the default run\'s pick', fb.every((e, i) => e.cheapest.id === fa[i].mined.id));
}
console.log(PASS ? `\n✓✓✓ LEAD RANK PASSES (${checks} checks)` : '\n✗ LEAD RANK FAILED');
process.exit(PASS ? 0 : 1);
