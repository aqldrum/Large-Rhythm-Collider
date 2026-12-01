// assert-onset-index.mjs — the Conductor's onset index is the row compiler with the chord taken out.
// The promise it rests on: mask + arbitrate gives exactly what compileGridAudioProgram emits for that chord.
import { gridRatioOwnerSolve } from '../engine/grid-core.js';
import { compileGridAudioProgram, selectedOwnerFractions, soundedAttacksPerCycle } from '../audio/cosmos-grid-audio-core.js';
import { normalizeHarmonyPolicy } from '../audio/harmony-policy.js';
import { CHORD_QUALITIES } from '../audio/sky-walk.js';
import { LAYER_NAMES, buildOnsetIndex, maskedActions, onsetIndexTransferables, onsetsNear, referenceDensity, soundedAttacks, toneMask,
  toneMaskFromFractions } from '../conduct/onset-index.js';

let PASS = true;
const check = (label, ok, detail = '') => { if (!ok) PASS = false; console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`); };
console.log('═══ CONDUCTOR ONSET INDEX — assertions ═══');

const GRIDS = [120, 5040, 5032, 19440, 21384, 69641, 29220, 38960, 23376];
const solves = GRIDS.map(g => gridRatioOwnerSolve(g)).filter(s => !s.tooLarge && s.ratioOwners.length);
check('the fixture field solved', solves.length === GRIDS.length, `${solves.length} of ${GRIDS.length}`);
const indexes = solves.map(buildOnsetIndex);
const chord = (root, intervals) => ({ root, policy: normalizeHarmonyPolicy({ chordTargets: intervals.map(i => i * 100), toleranceCents: 15 }) });
const chords = [...CHORD_QUALITIES.map((q, i) => chord((i * 500) % 1200, q.intervals)), chord(0, [0, 4, 7]), chord(701.955, [0, 4, 7]), chord(386.314, [0, 3, 7, 10]),
  chord(0, [0]), chord(0, Array.from({ length: 12 }, (_, i) => i)), chord(50, [0])];
const spell = (index, acts) => acts.map(a => `${a.tick}:${LAYER_NAMES[a.layer]}=${index.tones[a.tone].rawFraction}`).join('|');

console.log('\n  The compiler, action for action');
{
  let cases = 0, same = 0, masks = 0, sounded = 0, soundedOff = 0, actions = 0, withUnison = 0, empty = 0, first = '';
  for (const { root, policy } of chords) solves.forEach((s, i) => {
    const index = indexes[i], fractions = selectedOwnerFractions(s.ratioOwners, root, policy, 15);
    const program = compileGridAudioProgram({ grid: s.grid, ratioOwners: s.ratioOwners, selectedFractions: fractions, selectionKey: 'x' });
    const want = program.events.flatMap(e => e.layerActions.map(a => `${e.tick}:${a.layer}=${a.rawFraction}`)).join('|');
    const mask = toneMask(index, root, policy), got = maskedActions(index, mask);
    cases++; actions += got.length; if (!got.length) empty++; if (index.unisonId >= 0 && mask[index.unisonId]) withUnison++;
    if (spell(index, got) === want) same++; else if (!first) first = `grid ${s.grid} root ${root}`;
    if (String(mask) === String(toneMaskFromFractions(index, fractions))) masks++;
    if (soundedAttacks(index, mask, true) === program.soundedAttacks && program.soundedAttacks === soundedAttacksPerCycle(program.events, true, true)) sounded++;
    if (soundedAttacks(index, mask, false) === program.soundedAttacksNoFundamental) soundedOff++;
  });
  check('every chord gives the compiled program\'s actions', same === cases, `${same}/${cases}, ${actions.toLocaleString()} actions${first ? `; first miss ${first}` : ''}`);
  check('the cases include chords with 1/1, without it, and silent ones', withUnison > 0 && withUnison < cases && empty > 0, `${withUnison} with, ${empty} silent`);
  check('a policy and its selected fractions make the same mask', masks === cases);
  check('sounded attacks agree with the compiler\'s count, ROW 1/1 on', sounded === cases, `${sounded}/${cases}`);
  check('…and off', soundedOff === cases, `${soundedOff}/${cases}`);
}

console.log('\n  Arbitration at one tick on one layer');
{
  let collisions = 0, tonesAtCollision = 0;
  for (const ix of indexes) for (let i = 1; i < ix.tick.length; i++) if (ix.tick[i] === ix.tick[i - 1] && ix.layer[i] === ix.layer[i - 1]) { collisions++; if (ix.tone[i] !== ix.tone[i - 1]) tonesAtCollision++; }
  check('the fixture has real collisions between different tones, so the agreement above tests the rule', tonesAtCollision > 0, `${collisions} shared, ${tonesAtCollision} of different tones`);
}

console.log('\n  Shape');
check('rows are sorted by tick, layer, tone', indexes.every(ix => {
  for (let i = 1; i < ix.tick.length; i++) {
    const d = ix.tick[i] - ix.tick[i - 1] || ix.layer[i] - ix.layer[i - 1] || ix.tone[i] - ix.tone[i - 1];
    if (d < 0) return false;
  }
  return true;
}));
check('a tone id is its arbitration rank', indexes.every(ix => ix.tones.every((t, i) => i === 0 || ix.tones[i - 1].rawRatio <= t.rawRatio)));
{
  const share = ix => ix.unison.tick.length / (ix.unison.tick.length + ix.tick.length);
  check('literal 1/1 is apart on every star', indexes.every(ix => ix.unisonId < 0 || (!ix.tone.includes(ix.unisonId) && ix.unison.tick.length > 0)));
  check('its share varies by star, from almost none to most (so the fixture tests both)', indexes.some(ix => share(ix) > 0.8) && indexes.some(ix => share(ix) < 0.2),
    indexes.map(ix => `${ix.grid}:${(100 * share(ix)).toFixed(0)}%`).join(' '));
}
check('owners name the rhythms a note came from, with that note\'s ratio among theirs', indexes.every((ix, s) => {
  const own = new Map(); for (const o of solves[s].ratioOwners) own.set(`${o.key}|${o.fraction}`, 1);
  return [...ix.tick].every((_, i) => own.has(`${ix.owners[ix.owner[i]].key}|${ix.tones[ix.tone[i]].fraction}`));
}));
check('every array goes over a worker boundary by transfer, and arrives whole', (() => {
  const ix = buildOnsetIndex(solves[1]), before = String(ix.tick), copy = structuredClone(ix, { transfer: onsetIndexTransferables(ix) });
  return String(copy.tick) === before && ix.tick.length === 0 && copy.tones.length === indexes[1].tones.length;
})());
check('bad input is refused', [() => buildOnsetIndex({ grid: 1, ratioOwners: [{}] }), () => buildOnsetIndex({ grid: 120, ratioOwners: [] }),
  () => buildOnsetIndex({ grid: 2 ** 33, ratioOwners: [{}] }), () => buildOnsetIndex({ grid: 121, ratioOwners: solves[0].ratioOwners })]
  .every(f => { try { f(); return false; } catch { return true; } }));

console.log('\n  The live query against a plain search');
{
  let cases = 0, same = 0, found = 0, wrapped = 0, firstMiss = '';
  for (const [c, { root, policy }] of chords.entries()) { if (c % 5) continue; for (const ix of indexes) {
    const mask = toneMask(ix, root, policy), acts = [];
    // the reference: all winners with 1/1 masked out, one array
    const noUni = Uint8Array.from(mask); if (ix.unisonId >= 0) noUni[ix.unisonId] = 0;
    acts.push(...maskedActions(ix, noUni));
    for (const [center, half] of [[0, 30], [ix.grid - 3, 40], [ix.grid * 7 + 1234.5, 62.2], [ix.grid * 2.5, ix.grid * 1.3], [55, 0], [ix.grid * 3, 0]]) {
      const want = [];
      for (let m = 0; m * ix.grid <= center + half; m++) for (const a of acts) { const t = m * ix.grid + a.tick; if (Math.abs(t - center) <= half) want.push(`${t}:${a.layer}:${a.tone}`); }
      const got = onsetsNear(ix, mask, center, half); cases++; found += got.length;
      if (center + half >= ix.grid && got.some(o => o.tick >= ix.grid)) wrapped++;
      const ok = got.map(o => `${o.tick}:${o.layer}:${o.tone}`).sort().join() === want.sort().join() && got.every((o, i) => o.offset === o.tick - center && (i === 0 || Math.abs(got[i - 1].offset) <= Math.abs(o.offset)));
      if (ok) same++; else if (!firstMiss) firstMiss = `grid ${ix.grid} at ${center} ±${half}`;
    } } }
  check('same onsets, nearest first, through the loop wrap and over windows longer than a cycle', same === cases, `${same}/${cases}, ${found.toLocaleString()} found, ${wrapped} past a wrap${firstMiss ? `; ${firstMiss}` : ''}`);
  const ix = indexes[1], all = new Uint8Array(ix.tones.length).fill(1), full = onsetsNear(ix, all, 2000, 400);
  check('limit keeps the nearest', full.length > 3 && onsetsNear(ix, all, 2000, 400, { limit: 3 }).map(o => o.tick).join() === full.slice(0, 3).map(o => o.tick).join());
  check('nothing sounds before tick 0, and nonsense asks for nothing', onsetsNear(ix, all, 0, 5000).every(o => o.tick >= 0) &&
    onsetsNear(ix, all, NaN, 10).length === 0 && onsetsNear(ix, all, 10, -1).length === 0 && onsetsNear(ix, new Uint8Array(ix.tones.length), 2000, 400).length === 0);
  check('1/1 is never offered, even when the chord has it', full.every(o => o.tone !== ix.unisonId) && all[ix.unisonId] === 1);
  check('reference density is the scanned onsets over the grid', referenceDensity(ix) === ix.tick.length / ix.grid);
}

console.log(PASS ? '\nALL PASS' : '\nFAILURES');
process.exit(PASS ? 0 : 1);
