// assert-conduct-rhythm.mjs — RHYTHM end to end short of the browser: the gate, the row scheduler under it, the Conductor's
// taps, and the live engine (real programs, real scheduler, a stub AudioContext) holding its rate and its bars.
import { readFileSync } from 'node:fs';
import { createConductor } from '../conduct/conductor.js';
import { createAnchorGrid } from '../conduct/tempo-clock.js';
import { ANCHOR_DELTA, anchorDelta, createRhythmGate, offAnchorLevel } from '../conduct/rhythm-gate.js';
import { buildOnsetIndex, referenceDensity, toneMask } from '../conduct/onset-index.js';
import { programFromIndex } from '../conduct/index-program.js';
import { rhythmText } from '../ui/conductor-panel.js';
import { gridRatioOwnerSolve } from '../engine/grid-core.js';
import { SpatialGridRowPlayer } from '../audio/spatial-grid-row-player.js';
import { harmonicSelectionKey } from '../audio/cosmos-grid-audio-core.js';
import { normalizeHarmonyPolicy } from '../audio/harmony-policy.js';

let PASS = true;
const check = (label, ok, detail = '') => { if (!ok) PASS = false; console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`); };
console.log('═══ CONDUCTOR RHYTHM — assertions ═══');

console.log('\n  The gate');
{
  const beat = createAnchorGrid({ period: 0.5, origin: 10 }), full = createRhythmGate(beat, 1), half = createRhythmGate(beat, 0.5);
  check('GRIP 0 is no gate at all', createRhythmGate(beat, 0) === null && createRhythmGate(null, 1) === null);
  check('GRIP 1: on-anchor whole, off-anchor nothing', full(10, '3/2') === 1 && full(10.125, '3/2') === 1 && full(10.0625, '3/2') === 0);
  check('the window is ±20 ms and closes there', full(10.0199, '3/2') === 1 && full(9.9801, '3/2') === 1 && full(10.0202, '3/2') === 0);
  check('between, off-anchor is quieter and on-anchor is not', half(10, '3/2') === 1 && half(10.06, '3/2') === 0.25);
  check('off-anchor level falls all the way, and its inaudible tail is not booked', [0, 0.25, 0.5, 0.75].every((g, i, a) => !i || offAnchorLevel(g) < offAnchorLevel(a[i - 1])) && offAnchorLevel(0.9) === 0 && offAnchorLevel(0) === 1);
  check('literal 1/1 never fills an anchor; its octaves do', full(10, '1/1') === 0 && half(10, '1/1') === 0.25 && full(10, '2/1') === 1);
  check('at a fast beat the window never swallows the slot', anchorDelta(0.05) === 0.0125 && anchorDelta(0.125) === ANCHOR_DELTA && createRhythmGate(createAnchorGrid({ period: 0.2, origin: 0 }), 1)(0.02, '3/2') === 0);
  check('it holds far from the origin', full(10 + 0.125 * 40000 + 0.0199, '3/2') === 1 && full(10 + 0.125 * 40000 + 0.0205, '3/2') === 0);
}

// Drive the real scheduler over a program and record every attack.
function attacks(program, seconds, rate, gate) {
  const player = Object.create(SpatialGridRowPlayer.prototype), out = [];
  Object.assign(player, { rowFundamental: true, stats: {}, telemetry: null, _startVoice: (deck, action, when, gap, level) => out.push({ when, layer: action.layer, tone: action.rawFraction, level }) });
  player.setGate(gate);
  const deck = { program, lastToneByLayer: new Map(), cursorCycle: 0, cursorEvent: 0, startTime: 0 };
  player._scheduleDeck(deck, 0, seconds, 0, rate);
  return out;
}

const GRIDS = [5040, 5041, 5042, 5044, 5046, 5050, 5054, 5056, 5060].map(g => ({ grid: g, solve: gridRatioOwnerSolve(g) })).filter(x => x.solve.ratioOwners?.length);
const indexes = GRIDS.map(x => buildOnsetIndex({ grid: x.grid, ratioOwners: x.solve.ratioOwners }));

console.log('\n  The row scheduler');
{
  const policy = normalizeHarmonyPolicy({ chordTargets: [0, 400, 700] }), beat = createAnchorGrid({ period: 0.5, origin: 0.03 });
  const programs = indexes.map(ix => programFromIndex(ix, toneMask(ix, 0, policy), { selectionKey: 'x' })).filter(p => p.events.length);
  const key = a => `${a.when}|${a.layer}|${a.tone}`;
  let moved = 0, missing = 0, extra = 0, free = 0, on = 0, quiet = 0, louder = 0;
  for (const p of programs) {
    const rate = 400, all = attacks(p, 25, rate, null), gate1 = createRhythmGate(beat, 1), open = new Set(all.map(key));
    const chosen = attacks(p, 25, rate, gate1), want = new Set(all.filter(a => gate1(a.when, a.tone) > 0).map(key));
    for (const a of chosen) { if (!open.has(key(a))) moved++; if (!want.has(key(a))) extra++; }
    missing += want.size - new Set(chosen.map(key)).size; free += all.length; on += chosen.length;
    const mid = attacks(p, 25, rate, createRhythmGate(beat, 0.5));
    if (mid.length !== all.length || mid.some((a, i) => key(a) !== key(all[i]))) extra++;
    for (const a of mid) { if (a.level < 1) quiet++; if (a.level > 1) louder++; }
  }
  check('chosen notes sound at their own ticks, never moved', moved === 0 && on > 0, `${on} of ${free} attacks chosen`);
  check('exactly the on-anchor ones: refusing a note never changes which later notes strike', missing === 0 && extra === 0);
  // A hold the gate refuses is still a hold: 3/2 off the beat, then 3/2 again on it, is one note held, not a new one.
  const A = tick => ({ tick, layerActions: [{ layer: 'A', rawRatio: 1.5, rawFraction: '3/2', fraction: '3/2' }] });
  const held = { grid: 100, events: [A(1), A(5)], repeatCull: true };   // at 10 ticks/s: 0.1 s off, 0.5 s on (period 0.5, origin 0)
  check('a refused note leaves its layer\'s memory as if it had sounded', attacks(held, 1, 10, createRhythmGate(createAnchorGrid({ period: 0.5, origin: 0, subdivision: 1 }), 1)).length === 0 && attacks(held, 1, 10, null).length === 1);
  check('a middle GRIP keeps every note and quiets the off-anchor ones', quiet > 0 && louder === 0);
}

console.log('\n  Taps');
{
  const port = (id, name) => ({ id, name, state: 'connected', onmidimessage: null }), keys = port('k', 'Keys'), pad = port('p', 'Pad'), log = [];
  const access = () => ({ inputs: new Map([[keys.id, keys], [pad.id, pad]]), onstatechange: null });
  const rk = port('k', 'Keys'), rp = port('p', 'Pad'), rhythmAccess = { inputs: new Map([['k', rk], ['p', rp]]), onstatechange: null };
  const hooks = { harmony() {}, play() {}, rhythm: x => log.push(`rhythm ${x}`), beat: b => log.push(b), audioTime: ms => ms / 1000 };
  const c = createConductor({ hooks, midiRequest: async () => access(), rhythmMidiRequest: async () => rhythmAccess, now: () => 0, setTimer: () => 1, clearTimer() {} });
  const hit = (p, t, note = 36) => p.onmidimessage?.({ data: [0x99, note, 90], timeStamp: t });
  check('off, a tap does nothing', c.tap(0) === false && c.beat === null);
  await c.setRhythm(true);
  check('on: only the sky is told, and HARMONY is untouched', c.rhythm && !c.harmony && log.join() === 'rhythm true' && keys.onmidimessage === null);
  check('DRUMS come on with RHYTHM by default, and can still be switched off', c.drums && c.setDrums(false) === false && c.setDrums(true) === true);
  for (const t of [1000, 1500, 2000]) hit(rp, t);
  check('three taps are not a beat', c.beat === null && c.taps === 3);
  hit(rp, 2500);
  check('four are: first tap = downbeat', Math.abs(c.beat.period - 0.5) < 1e-9 && Math.abs(c.beat.origin - 1) < 1e-9 && log.length === 2);
  c.tap(3000); check('the pad and the hand share one run', c.taps === 5 && log.length === 3);
  await c.setHarmony(true);
  const before = log.length; hit(rk, 3500); check('HARMONY on the same keyboard stops its chords re-tapping a set beat…', log.length === before);
  c.chooseInput('k'); hit(rp, 3500); check('…but another pad still taps', log.length === before + 1);
  await c.setRhythm(false); hit(rp, 4000);
  check('off: the beat is forgotten, ports closed, HARMONY still on', log.at(-1) === 'rhythm false' && c.beat === null && c.taps === 0 && rp.onmidimessage === null && c.harmony && !c.drums);
  await c.setHarmony(false);
  const sloppy = createConductor({ hooks: { ...hooks, beat: b => log.push(['sloppy', b]) }, rhythmMidiRequest: async () => { throw new Error('no'); } });
  await sloppy.setRhythm(true);
  check('a refused MIDI leaves RHYTHM on for tapping by hand, and says why', sloppy.rhythm && /refused/.test(sloppy.rhythmNote));
  for (const t of [1000, 1600, 2060, 2660]) sloppy.tap(t);
  check('uneven taps set no beat', sloppy.beat === null && sloppy.taps === 4);
  let grant; const slow = createConductor({ hooks, rhythmMidiRequest: () => new Promise(r => { grant = r; }) }), late = port('l', 'L');
  const asking = slow.setRhythm(true); await slow.setRhythm(false); grant({ inputs: new Map([['l', late]]), onstatechange: null }); await asking;
  check('leaving while the browser asks never opens a port', !slow.rhythm && late.onmidimessage === null);
}

console.log('\n  The panel');
{
  const t = x => rhythmText({ rhythm: true, note: '', beat: null, taps: 0, sky: {}, ...x });
  check('off, waiting, counting, uneven', rhythmText({ rhythm: false }).state === 'OFF' && /starting on the 1/.test(t({}).line) && t({ taps: 2 }).line === '2 more' && /uneven/.test(t({ taps: 5 }).line));
  const beat = { period: 0.5, origin: 0 };
  check('locked: the tempo, and what SPEED buys', /120\.0 BPM · about 10% of 16ths.*SPEED up/.test(t({ beat, sky: { notesPerSec: 2.5, delta: 0.02 } }).line) && !/SPEED up/.test(t({ beat, sky: { notesPerSec: 32, delta: 0.02 } }).line));
}

console.log('\n  The live engine');
{
  // A stub AudioContext: any create* returns a node whose params and methods do nothing. Only the clock is real.
  const param = () => new Proxy({ value: 0 }, { get: (o, k) => (k in o ? o[k] : () => param), set: (o, k, v) => { o[k] = v; return true; } });
  const node = () => new Proxy({}, { get: (o, k) => { if (k in o) return o[k]; if (['connect', 'disconnect', 'start', 'stop', 'setPeriodicWave', 'addEventListener', 'removeEventListener', 'setPosition', 'setOrientation', 'getChannelData'].includes(k)) return k === 'getChannelData' ? () => new Float32Array(8) : () => {}; if (typeof k === 'symbol' || k === 'then') return undefined; return (o[k] = param()); }, set: (o, k, v) => { o[k] = v; return true; } });
  let clock = 0, tick = null;
  const ctx = new Proxy({ sampleRate: 48000, state: 'running', destination: node(), listener: node(), outputLatency: 0.05 }, {
    get: (o, k) => { if (k === 'currentTime') return clock; if (k === 'getOutputTimestamp') return undefined; if (k in o) return o[k]; if (typeof k === 'string' && k.startsWith('create')) return () => node(); return () => Promise.resolve(); } });
  globalThis.window = { AudioContext: function () { return ctx; }, addEventListener() {}, performance };
  const realInterval = globalThis.setInterval; globalThis.setInterval = fn => { tick = fn; return 1; };
  const audio = await import('../audio/cosmos-audio.js');
  audio.initAudio();
  globalThis.setInterval = realInterval;
  const booked = [], start = SpatialGridRowPlayer.prototype._startVoice;
  SpatialGridRowPlayer.prototype._startVoice = function (deck, action, when, gap, level) {
    booked.push({ when, key: deck.program.selectionKey, tone: action.rawFraction, at: clock, level, grid: deck.program.grid });
    const cents = deck.centsByFraction.get(action.fraction); this.soundedTones.set(action.fraction, { cents, when });
  };
  audio.setMix(1); audio.setDwell(0);
  let generation = 0, key = '', field = [];
  const gen = new Map();
  function flight(stars = indexes) {
    const root = audio.currentSkyRoot(), policy = audio.currentHarmonyPolicy(), now = harmonicSelectionKey(root, policy);
    if (now !== key || field.length !== stars.length) {
      if (!gen.has(now)) gen.set(now, generation++); key = now;
      field = stars.map(ix => ({ id: ix.grid, program: programFromIndex(ix, toneMask(ix, root.cents, policy), { selectionKey: now, generation: gen.get(now) }), position: [1, 0, 0], distance: 1, gain: 1, cutoff: 8000 }));
    }
    audio.setGridSpatialField(field);
  }
  const run = (seconds, each = () => {}) => { const end = clock + seconds; while (clock < end - 1e-9) { clock += 0.025; tick(); flight(); each(); } };
  audio.setTargetOnsetRate(32);
  flight(); run(5);
  const free = booked.length, lawRate = audio.currentRhythm().ticksPerSec;
  check('the stub engine plays (so nothing below is vacuous)', free > 20 && lawRate > 1, `${free} attacks in 5 s at ${lawRate.toFixed(0)} ticks/s`);
  check('no groove: every attack is at full level', booked.every(b => b.level === 1) && !audio.currentRhythm().locked);

  const period = 0.5, origin = clock - 1.49, beat = createAnchorGrid({ period, origin });
  check('a beat locks', audio.setRhythmBeat({ period, origin }) && audio.currentRhythm().locked);
  audio.noteRhythmField(indexes.reduce((s, ix) => s + referenceDensity(ix), 0));
  booked.length = 0; let rates = new Set(), chords = new Set();
  run(60, () => { rates.add(audio.currentRhythm().ticksPerSec); chords.add(key); });
  const off = b => Math.abs((b.when - origin) / beat.step - Math.round((b.when - origin) / beat.step)) * beat.step;
  const lateClamp = b => b.when <= b.at + 1e-9;   // the scheduler's own ≤12 ms late clamp
  check('GRIP 1: every attack is on an anchor', booked.length > 50 && booked.every(b => off(b) <= 0.0201 || lateClamp(b)), `${booked.length} attacks, worst ${(1000 * Math.max(...booked.map(off))).toFixed(1)} ms`);
  check('…and none is literal 1/1', booked.every(b => b.tone !== '1/1'));
  check('the rate is held through chord changes', rates.size === 1 && chords.size > 1 && [...rates][0] === lawRate, `${chords.size} chords, 1 rate`);

  // In time order, wherever the harmony changes between two attacks, a bar line (less the window) lies between them.
  const bar = period * 4, barOf = b => Math.floor((b.when + 0.0201 - origin) / bar), sorted = [...booked].sort((a, b) => a.when - b.when);
  let changes = 0, astray = 0;
  for (let i = 1; i < sorted.length; i++) if (sorted[i].key !== sorted[i - 1].key) { changes++; if (barOf(sorted[i]) === barOf(sorted[i - 1])) astray++; }
  check('chord changes land on bar lines: the old chord stops at one, the new one starts there', changes > 5 && astray === 0, `${changes} changes, ${astray} inside a bar`);

  const held = audio.currentRhythm().ticksPerSec;
  audio.setTargetOnsetRate(64);
  check('SPEED scales the held rate by its own factor, at once', Math.abs(audio.currentRhythm().ticksPerSec - Math.min(8000, held * 2)) < 1e-6);
  audio.setTargetOnsetRate(32);
  check('…and back', Math.abs(audio.currentRhythm().ticksPerSec - held) < 1e-6);
  audio.noteRhythmField(1.5 * indexes.reduce((s, ix) => s + referenceDensity(ix), 0));
  const asked = clock; let changedAt = null;
  run(5, () => { if (changedAt === null && audio.currentRhythm().ticksPerSec !== held) changedAt = clock; });
  const past = changedAt === null ? NaN : (changedAt - origin) % bar;
  check('flying to a denser sky moves the rate on a downbeat, and only there', changedAt !== null && past < 0.0251 && Math.abs(audio.currentRhythm().ticksPerSec - held / 1.5) < 1e-6, `asked ${(asked - origin).toFixed(2)}, taken ${past.toFixed(3)} s into a bar`);

  audio.setRhythmGrip(0); booked.length = 0; run(5);
  check('GRIP 0 sounds everything again, the rate still held', booked.some(b => off(b) > 0.03) && booked.every(b => b.level === 1) && audio.currentRhythm().locked);
  audio.setRhythmGrip(0.5); booked.length = 0; run(5);
  check('a middle GRIP: off-anchor quieter, on-anchor whole', booked.some(b => b.level === 0.25) && booked.some(b => b.level === 1));
  audio.setRhythmGrip(1); booked.length = 0; const t0 = clock + 0.3; run(30);
  const slots = new Set(booked.filter(b => b.when >= t0).map(b => Math.round((b.when - origin) / beat.step))).size / ((clock + 0.25 - t0) / beat.step);
  const said = 1 - Math.exp(-2 * 0.02 * audio.currentRhythm().notesPerSec);
  check('the fill the panel reports is near what the engine fills', Math.abs(slots - said) < 0.15, `said ${Math.round(said * 100)}%, filled ${Math.round(slots * 100)}%`);
  audio.setRhythmBeat(null); run(1);
  const unlocked = audio.currentRhythm(), lawNotes = unlocked.ticksPerSec * field.reduce((d, f) => d + f.program.soundedAttacks / f.program.grid, 0);
  booked.length = 0; run(3);
  check('letting go returns to SPEED\'s law', !unlocked.locked && Math.abs(lawNotes / 32 - 1) < 0.07 && booked.every(b => b.level === 1), `${lawNotes.toFixed(1)} notes/s for SPEED 32`);
  check('a silent context answers null for a tap time that is not a number', audio.audioTimeOf(NaN) === null && Number.isFinite(audio.audioTimeOf(performance.now())));
  check('no phase of the scheduler threw', window.__cosmosHealth === undefined || window.__cosmosHealth().throws === 0);
  SpatialGridRowPlayer.prototype._startVoice = start;
}

console.log('\n  Flight wiring');
{
  const flight = readFileSync(new URL('../flight-view.js', import.meta.url), 'utf8');
  check('leaving the flight switches RHYTHM off too', /conductor\.setHarmony\(false\);[^\n]*\n\s+conductor\.setRhythm\(false\);/.test(flight));
  check('indexes live while either toggle wants them', flight.includes('if (wantsIndexes() || !cosmos) return;') && flight.includes('if (wantsIndexes()) requestOnsetIndex('));
}
console.log(PASS ? '\nALL PASS' : '\nFAILURES');
process.exit(PASS ? 0 : 1);
