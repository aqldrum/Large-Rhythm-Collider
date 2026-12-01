// assert-sky-speed.mjs — SPEED is the whole sky's note rate, and a root/chord change may not move it.
// The 12-01 bug: SPEED took its tempo from a median of grid/events, and events include repeat-holds that never
// sound. With 1/1 in the selection most events are holds; a root change that drops 1/1 removed them, the gap
// jumped ~50×, and one unchanged knob went from 3 to 160 attacks/s.
import { gridRatioOwnerSolve } from '../engine/grid-core.js';
import { compileGridAudioProgram, selectedOwnerFractions, soundedAttacksPerCycle } from '../audio/cosmos-grid-audio-core.js';
import { normalizeHarmonyPolicy } from '../audio/harmony-policy.js';
import { onsetRateToTickRate, skyOnsetTicks } from '../audio/cosmos-audio.js';
import { SpatialGridRowPlayer } from '../audio/spatial-grid-row-player.js';

let PASS = true;
const check = (label, ok, detail = '') => { if (!ok) PASS = false; console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`); };
console.log('═══ COSMOS SKY SPEED — assertions ═══');

const TARGET = 2.5, ROOTS = [0, 701.955, 386.314, 498.045, 884.359, 1088.269, 203.91, 315.641];
const FIELD = [19440, 21384, 69641, 29220, 38960, 23376].map(G => gridRatioOwnerSolve(G));
check('the fixture field solved', FIELD.every(s => !s.tooLarge && s.ratioOwners.length));
const triad = normalizeHarmonyPolicy({ chordTargets: [0, 400, 700], toleranceCents: 15 });
const programsAt = root => FIELD.map(s => compileGridAudioProgram({ grid: s.grid, ratioOwners: s.ratioOwners,
  selectedFractions: selectedOwnerFractions(s.ratioOwners, root, triad, 15), selectionKey: `r${root}` }));

// Drive the REAL scheduler over one cycle (1 tick = 1 s, nothing late) and count the ticks that strike.
function playerAttacks(program, rowFundamental) {
  const player = Object.create(SpatialGridRowPlayer.prototype), struck = new Set();
  Object.assign(player, { rowFundamental, stats: {}, telemetry: null, _startVoice: (deck, action, when) => struck.add(when) });
  const deck = { program, lastToneByLayer: new Map(), cursorCycle: 0, cursorEvent: 0, startTime: 0 };
  player._scheduleDeck(deck, 0, program.grid - 0.5, 0, 1);
  return struck.size;
}

const byRoot = ROOTS.map(root => ({ root, programs: programsAt(root) }));
const all = byRoot.flatMap(x => x.programs).filter(p => p.events.length);
check('the compiled count equals what the real scheduler strikes in a cycle, ROW 1/1 on',
  all.every(p => playerAttacks(p, true) === p.soundedAttacks));
check('…and off', all.every(p => playerAttacks(p, false) === p.soundedAttacksNoFundamental));
check('muting 1/1 removes attacks somewhere (the off count is not a copy of the on count)',
  all.some(p => p.soundedAttacksNoFundamental !== p.soundedAttacks));

const median = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const rateOf = (programs, gap, fundamental = true) => {
  const { ticksPerSec } = onsetRateToTickRate(TARGET, gap);
  return programs.reduce((sum, p) => sum + ticksPerSec * playerAttacks(p, fundamental) / p.grid, 0);
};
const heard = byRoot.map(({ programs }) => rateOf(programs, skyOnsetTicks(programs)));
check('the whole sky sounds exactly SPEED notes/s at every root', heard.every(r => Math.abs(r - TARGET) < 1e-9),
  heard.map(r => r.toFixed(2)).join(' '));
const old = byRoot.map(({ programs }) => rateOf(programs, median(programs.filter(p => p.events.length).map(p => p.grid / p.events.length))));
check('this field does reproduce the bug under the old median law (so the guard above is not vacuous)',
  Math.max(...old) / Math.min(...old) > 20, `old law: ${old.map(r => r.toFixed(1)).join(' ')}`);
check('with ROW 1/1 off the muted tones are not counted', byRoot.every(({ programs }) => {
  const gap = skyOnsetTicks(programs, false);
  return gap === 0 || Math.abs(rateOf(programs, gap, false) - TARGET) < 1e-9;
}));

check('mid-change, a mix of old- and new-root programs still totals SPEED', (() => {
  const mixed = byRoot[0].programs.map((p, i) => (i % 2 ? byRoot[4].programs[i] : p));
  return Math.abs(rateOf(mixed, skyOnsetTicks(mixed)) - TARGET) < 1e-9;
})());
check('a silent star adds nothing; an all-silent field yields 0 ("keep the rate we have")', (() => {
  const silent = { grid: 120, events: [], soundedAttacks: 0, soundedAttacksNoFundamental: 0 };
  return skyOnsetTicks([...byRoot[0].programs, silent]) === skyOnsetTicks(byRoot[0].programs) &&
    skyOnsetTicks([silent]) === 0 && onsetRateToTickRate(TARGET, skyOnsetTicks([silent])) === null && skyOnsetTicks([]) === 0;
})());
check('holds clear at the loop wrap: a loop-constant layer still counts once', soundedAttacksPerCycle(
  [0, 4, 8].map(tick => ({ tick, layerActions: [{ layer: 'A', rawFraction: '3/2' }] }))) === 1);

console.log(PASS ? '\nALL PASS' : '\nFAILURES');
process.exit(PASS ? 0 : 1);
