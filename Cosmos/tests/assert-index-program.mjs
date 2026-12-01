// assert-index-program.mjs — a program assembled from the onset index SOUNDS exactly as the compiled one. Both are driven
// through the real scheduler (SpatialGridRowPlayer._scheduleDeck / _seedDeck / _syncCursor), from many starting ticks.
import { gridRatioOwnerSolve } from '../engine/grid-core.js';
import { compileGridAudioProgram, selectedOwnerFractions } from '../audio/cosmos-grid-audio-core.js';
import { normalizeHarmonyPolicy } from '../audio/harmony-policy.js';
import { CHORD_QUALITIES } from '../audio/sky-walk.js';
import { SpatialGridRowPlayer } from '../audio/spatial-grid-row-player.js';
import { buildOnsetIndex, toneMask } from '../conduct/onset-index.js';
import { programFromIndex } from '../conduct/index-program.js';

let PASS = true;
const check = (label, ok, detail = '') => { if (!ok) PASS = false; console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`); };
console.log('═══ CONDUCTOR INDEX PROGRAM — assertions ═══');

const solves = [5032, 5040, 5042, 19440, 21384, 69641, 23376].map(g => gridRatioOwnerSolve(g));
const indexes = solves.map(buildOnsetIndex);
const chords = [[0, [0, 4, 7]], [0, [0, 3, 7, 10]], [702, [0, 4, 7]], [0, [0]], [300, [0, 2, 4, 7, 11]], ...CHORD_QUALITIES.slice(0, 12).map((q, i) => [(i * 700) % 1200, q.intervals])];

// every note struck in `cycles` cycles from a deck installed at `startTick`, 1 tick = 1 s
function play(program, { startTick = 0, cycles = 2, rowFundamental = true }) {
  const out = [], player = Object.create(SpatialGridRowPlayer.prototype);
  Object.assign(player, { rowFundamental, stats: {}, telemetry: null,
    _startVoice: (deck, action, when, gap) => out.push(`${when}:${action.layer}=${action.rawFraction}/${action.fraction}~${gap}`) });
  const deck = { program, lastToneByLayer: new Map(), cursorCycle: 0, cursorEvent: 0, startTime: startTick };
  player._syncCursor(deck, startTick); player._seedDeck(deck, startTick);
  player._scheduleDeck(deck, startTick, startTick + cycles * program.grid - 0.5, 0, 1);
  return out.join('|');
}

let cases = 0, same = 0, tones = 0, counts = 0, full = 0, lean = 0, notes = 0, miss = '';
for (const [root, intervals] of chords) solves.forEach((s, i) => {
  const policy = normalizeHarmonyPolicy({ chordTargets: intervals.map(x => x * 100), toleranceCents: 15 });
  const want = compileGridAudioProgram({ grid: s.grid, ratioOwners: s.ratioOwners, selectedFractions: selectedOwnerFractions(s.ratioOwners, root, policy, 15), selectionKey: 'k', generation: 3 });
  const got = programFromIndex(indexes[i], toneMask(indexes[i], root, policy), { selectionKey: 'k', generation: 3 });
  full += want.events.length; lean += got.events.length;
  const key = p => JSON.stringify([...p.selectedTones].sort((a, b) => a.fraction.localeCompare(b.fraction)));
  const gotKey = key(got), wantKey = key({ selectedTones: want.selectedTones.filter(t => gotKey.includes(`"${t.fraction}"`)) });
  if (gotKey === wantKey && got.programKey === want.programKey) tones++;
  if (got.soundedAttacks === want.soundedAttacks && got.soundedAttacksNoFundamental === want.soundedAttacksNoFundamental) counts++;
  for (const rowFundamental of [true, false]) for (const f of [0, 0.13, 0.5, 0.871, 3.37]) {
    const opts = { startTick: Math.floor(f * s.grid), rowFundamental }, a = play(want, opts), b = play(got, opts);
    cases++; notes += b ? b.split('|').length : 0;
    if (a === b) same++; else if (!miss) miss = `grid ${s.grid} root ${root} from ${opts.startTick} fundamental ${rowFundamental}`;
  }
});
check('every note, its tick, layer, ratio and length, from five starting points, ROW 1/1 on and off', same === cases, `${same}/${cases}, ${notes.toLocaleString()} notes${miss ? `; first miss ${miss}` : ''}`);
check('the same program key, and each selected tone with its cents and its rhythm', tones === chords.length * solves.length, `${tones}`);
check('SPEED counts the same attacks, ROW 1/1 on and off', counts === chords.length * solves.length);
check('and it carries far fewer events', lean < full / 5, `${lean.toLocaleString()} of ${full.toLocaleString()}`);
check('a chord with nothing here is an empty program, not an error', (() => { const p = programFromIndex(indexes[0], new Uint8Array(indexes[0].tones.length)); return p.events.length === 0 && p.soundedAttacks === 0 && play(p, {}) === ''; })());
console.log(PASS ? '\nALL PASS' : '\nFAILURES');
process.exit(PASS ? 0 : 1);
