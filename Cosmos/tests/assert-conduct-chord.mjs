// assert-conduct-chord.mjs — the Conductor's chord collector and the frame a played chord sets.
import { conductFrame, createChordCollector, parseMidi } from '../conduct/chord-collector.js';
import { buildOnsetIndex, toneMask } from '../conduct/onset-index.js';
import { normalizeHarmonyPolicy, signedCircularCentsDistance } from '../audio/harmony-policy.js';
import { gridRatioOwnerSolve } from '../engine/grid-core.js';
import { CHORD_QUALITIES } from '../audio/sky-walk.js';

let PASS = true;
const check = (label, ok, detail = '') => { if (!ok) PASS = false; console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`); };
console.log('═══ CONDUCTOR CHORD — assertions ═══');
const pcs = c => c && c.pcs.join(',');
// strike notes at t (ms), `roll` apart
const strike = (c, notes, t, roll = 4) => { let out = null; notes.forEach((n, i) => { out = c.noteOn(n, 0.8, t + i * roll) ?? out; }); return out; };
const lift = (c, notes, t) => { let out = null; for (const n of notes) out = c.noteOff(n, t) ?? out; return out; };

console.log('\n  Messages');
check('note on, note off, velocity-0 note on, all notes off', parseMidi([0x93, 60, 127]).type === 'on' && parseMidi([0x93, 60, 127]).channel === 3 &&
  parseMidi([0x80, 60, 64]).type === 'off' && parseMidi([0x90, 60, 0]).type === 'off' && parseMidi([0xb0, 123, 0]).type === 'alloff');
check('anything else is not a note', [[0xb0, 1, 60], [0xe0, 0, 64], [0xf8], [], null].every(d => parseMidi(d) === null));

console.log('\n  Gathering');
{
  const c = createChordCollector();
  check('nothing until the gesture settles', strike(c, [57, 60, 64], 1000) === null && c.poll(1050) === null && c.nextDue() === 1068);
  const a = c.poll(1068);
  check('then one chord, with its bass and its pitch classes', pcs(a) === '0,4,9' && a.bassPc === 9 && a.notes.join() === '57,60,64' && a.at === 1000);
  check('it latches through the release', lift(c, [57, 60, 64], 1300) === null && c.poll(5000) === null && pcs(c.chord) === '0,4,9' && c.heldNotes.length === 0);
  strike(c, [57, 60, 64], 2000);
  check('the same shape again changes nothing', c.poll(2100) === null);
  lift(c, [57, 60, 64], 2101);
  strike(c, [60, 64, 69], 2500);
  const inv = c.poll(2600);
  check('an inversion is a new chord (its bass moved), same pitch classes', pcs(inv) === '0,4,9' && inv.bassPc === 0);
}
{
  const c = createChordCollector();
  strike(c, [48, 52, 55], 0, 45);
  check('a chord rolled 45 ms a note is one chord', pcs(c.poll(400)) === '0,4,7');
  const d = createChordCollector();
  strike(d, [48, 52, 55], 0, 45); strike(d, [59, 62, 66, 69], 135, 45);
  check('…but a long roll is cut at the gather limit, so the sky is never kept waiting', pcs(d.chord) !== null && d.chord.at === 0 && d.chord.pcs.length < 7, pcs(d.chord));
  const e = createChordCollector();
  strike(e, [48, 52, 55], 0); lift(e, [48, 52, 55], 30);
  check('a 30 ms stab still counts, though every key is up again before it settles', pcs(e.poll(100)) === '0,4,7');
  const f = createChordCollector();
  strike(f, [48, 52, 55], 0);
  check('a later note-on delivers a chord nobody polled for', pcs(f.noteOn(72, 0.5, 900)) === '0,4,7');
}
console.log('\n  What is not a chord');
{
  const c = createChordCollector();
  strike(c, [48, 52, 55], 0); c.poll(100); lift(c, [48, 52, 55], 200);
  let any = null;
  [60, 62, 64, 65, 67].forEach((n, i) => { any = c.noteOn(n, 0.7, 1000 + i * 150) ?? any; any = c.noteOff(n, 1100 + i * 150) ?? any; any = c.poll(1140 + i * 150) ?? any; });
  check('a melody over a let-go chord leaves it alone', any === null && pcs(c.chord) === '0,4,7');
  strike(c, [36, 48], 3000);
  check('octaves are one pitch class; a dyad is not enough by default', c.poll(3100) === null && pcs(c.chord) === '0,4,7');
  const d = createChordCollector({ minPitchClasses: 2 });
  strike(d, [48, 55], 0);
  check('…and is when asked for', pcs(d.poll(100)) === '0,7');
}
console.log('\n  Held keys, added notes, legato');
{
  const c = createChordCollector();
  strike(c, [36], 0); c.poll(100);                                             // left hand holds C
  strike(c, [64, 67, 70], 500); const a = c.poll(600);
  check('a held bass belongs to the stabs above it', pcs(a) === '0,4,7,10' && a.bassPc === 0);
  lift(c, [64, 67, 70], 900); strike(c, [65, 69, 72], 1000);
  check('…and to the next ones', pcs(c.poll(1100)) === '0,5,9' && c.chord.bassPc === 0);
  c.noteOn(74, 0.8, 1500);
  check('one note added to a held shape re-reads the shape', pcs(c.poll(1600)) === '0,2,5,9');
}
{
  const c = createChordCollector();
  strike(c, [48, 52, 55], 0); c.poll(100);
  strike(c, [53, 57, 60], 500); const blurred = c.poll(580);
  const fixed = lift(c, [48, 52, 55], 620);
  check('legato overlap: the old fingers are taken back out when they lift', blurred.pcs.length > 3 && pcs(c.chord) === '0,5,9' && c.chord.bassPc === 5 && fixed.revised === true, `${pcs(blurred)} → ${pcs(c.chord)}`);
  lift(c, [53], 640);
  check('lifting the new chord\'s own keys never thins it', pcs(c.chord) === '0,5,9');
  const d = createChordCollector();
  strike(d, [36], 0); d.poll(100); strike(d, [64, 67, 70], 500); d.poll(600); lift(d, [36], 2000);
  check('an old key lifted long after is a release, not a correction', pcs(d.chord) === '0,4,7,10');
  d.releaseAll(); check('a lost port holds nothing and keeps the chord', d.heldNotes.length === 0 && pcs(d.chord) === '0,4,7,10');
  d.reset(); check('off forgets it', d.chord === null);
}

console.log('\n  The frame: what SOUNDS is what was played');
{
  const fr = conductFrame({ pcs: [0, 4, 9], bassPc: 9 });
  check('an A minor triad on A is the sky\'s own 1/1 frame', fr.rootCents === 0 && fr.targets.join() === '0,300,700');
  check('C over the same sky roots 300¢ up; an inversion keeps its pitches', conductFrame({ pcs: [0, 4, 7], bassPc: 0 }).rootCents === 300 && conductFrame({ pcs: [0, 4, 7], bassPc: 4 }).targets.join() === '0,300,800');
  check('a non-number offset is no offset', conductFrame({ pcs: [0], bassPc: 9 }, NaN).rootCents === 0);
  const ix = [5040, 19440, 38960].map(g => buildOnsetIndex(gridRatioOwnerSolve(g)));
  let cases = 0, worst = 0, sounded = 0, covered = 0, wanted = 0;
  for (const offset of [0, 37, -412.5, 1133]) for (const q of CHORD_QUALITIES) for (let bass = 0; bass < 12; bass++) {
    const played = q.intervals.map(i => (bass + i) % 12), { rootCents, targets } = conductFrame({ pcs: played, bassPc: bass }, offset);
    const policy = normalizeHarmonyPolicy({ chordTargets: targets, toleranceCents: 15 }); const got = new Set(); cases++;
    for (const index of ix) toneMask(index, rootCents, policy).forEach((on, t) => {
      if (!on) return;
      const absolute = index.tones[t].cents + offset;                          // cents above A, as it leaves the speakers
      const miss = Math.min(...played.map(p => Math.abs(signedCircularCentsDistance(absolute, (p - 9) * 100))));
      worst = Math.max(worst, miss); sounded++;
      got.add(played.find(p => Math.abs(signedCircularCentsDistance(absolute, (p - 9) * 100)) <= 15.001));
    });
    wanted += new Set(played).size; covered += got.size;
  }
  check('every selected tone lies within 15¢ of a note that was played, at four detunings', worst <= 15.0001 && sounded > 10000, `${cases} chords, ${sounded.toLocaleString()} tones, worst ${worst.toFixed(2)}¢`);
  check('three stars already cover most played notes (a field of 20 is the real case)', covered / wanted > 0.8, `${(100 * covered / wanted).toFixed(0)}%`);
}
console.log(PASS ? '\nALL PASS' : '\nFAILURES');
process.exit(PASS ? 0 : 1);
