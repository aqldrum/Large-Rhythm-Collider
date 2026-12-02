// assert-conduct-drums.mjs — Conductor DRUMS short of the browser: which ratios drum (only the bands around the CURRENT
// chord's pitch classes), their hits from the onset index, Avery's lab sound, the flam guard, the row scheduler booking and
// striking them under the same gate, the budget, the Conductor's switch, and the wiring.
import { readFileSync } from 'node:fs';
import { DRUM_PEAK, DRUM_SOUND, createFlamGuard, drumAccent, drumDistances, drumEventsFromIndex, drumGuardMs, drumHitSpec, drumLift } from '../audio/node-drums.js';
import { buildOnsetIndex, maskedActions, toneMask } from '../conduct/onset-index.js';
import { programFromIndex } from '../conduct/index-program.js';
import { createConductor } from '../conduct/conductor.js';
import { createAnchorGrid } from '../conduct/tempo-clock.js';
import { createRhythmGate } from '../conduct/rhythm-gate.js';
import { gridRatioOwnerSolve } from '../engine/grid-core.js';
import { SpatialGridRowPlayer, culledGridRowFrequency } from '../audio/spatial-grid-row-player.js';
import { normalizeHarmonyPolicy, matchHarmonyTarget } from '../audio/harmony-policy.js';

let PASS = true;
const check = (label, ok, detail = '') => { if (!ok) PASS = false; console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`); };
console.log('═══ CONDUCTOR DRUMS — assertions ═══');

const GRIDS = [840, 2520, 5040, 1260].map(g => ({ grid: g, solve: gridRatioOwnerSolve(g) })).filter(x => x.solve.ratioOwners?.length);
const indexes = GRIDS.map(x => buildOnsetIndex({ grid: x.grid, ratioOwners: x.solve.ratioOwners }));
const MAJOR = normalizeHarmonyPolicy({ chordTargets: [0, 400, 700] }), MINOR = normalizeHarmonyPolicy({ chordTargets: [0, 300, 700] });
const offFrame = c => { const r = ((c % 100) + 100) % 100; return r > 50 ? 100 - r : r; };

console.log('\n  Which ratios drum');
{
  let drums = 0, inBand = true, notTone = true, nonChordWouldHave = 0, sixFifthMinor = false, sixFifthMajor = false;
  for (const ix of indexes) for (const [policy, root] of [[MAJOR, 0], [MINOR, 0], [MAJOR, 231.17]]) {
    const dist = drumDistances(ix, root, policy), tones = toneMask(ix, root, policy);
    ix.tones.forEach((t, id) => {
      const dev = Math.abs(matchHarmonyTarget(t.cents, root, policy).deviationCents);
      if (dist[id] > 0) { drums++; if (!(dev > 15 && dev <= DRUM_SOUND.band && Math.abs(dist[id] - dev) < 1e-3)) inBand = false; if (tones[id]) notTone = false; }
      else if (dev > 15 && dev <= DRUM_SOUND.band) inBand = false;
      // the old reading (any of the twelve pitch classes) would have drummed this one; the chord reading must not
      if (!dist[id] && offFrame(t.cents - root) > 15 && offFrame(t.cents - root) <= DRUM_SOUND.band && dev > DRUM_SOUND.band) nonChordWouldHave++;
      if (root === 0 && t.fraction === '6/5' && dist[id] > 0) { if (policy === MINOR) sixFifthMinor = true; else sixFifthMajor = true; }
    });
  }
  check('exactly the ratios 15–44¢ from a chord tone drum', inBand && drums > 0, `${drums} drum tones over ${indexes.length} stars × 3 chords`);
  check('no tone is also a drum', notTone);
  check('a ratio near a NON-chord pitch class does not drum', nonChordWouldHave > 0, `${nonChordWouldHave} the all-twelve reading would have taken`);
  check('6/5 drums under a minor chord (16¢ sharp of its third), not under major', sixFifthMinor && !sixFifthMajor);
  const tight = normalizeHarmonyPolicy({ chordTargets: [0, 400, 700], toleranceCents: 10 });
  const ix = indexes[0], d = drumDistances(ix, 0, tight);
  check('the band starts at the policy’s own tone window', ix.tones.some((t, id) => d[id] > 10 && d[id] <= 15));
}

console.log('\n  Their hits');
{
  let ordered = true, complete = true, noUnison = true, total = 0;
  for (const ix of indexes) {
    const dist = drumDistances(ix, 0, MAJOR), events = drumEventsFromIndex(ix, dist);
    const mask = Uint8Array.from(dist, x => (x > 0 ? 1 : 0)), want = maskedActions(ix, mask).length;
    const got = events.reduce((n, e) => n + e.hits.length, 0); total += got;
    if (got !== want) complete = false;
    for (let i = 1; i < events.length; i++) if (!(events[i].tick > events[i - 1].tick)) ordered = false;
    for (const e of events) for (const h of e.hits) if (h.rawFraction === '1/1' || !(h.dev > 15)) noUnison = false;
  }
  check('every onset of a drum ratio strikes (repeats too), arbitrated like the tones', complete && total > 0, `${total} hits a cycle over ${indexes.length} stars`);
  check('one event per tick, ascending', ordered);
  check('no literal 1/1, every hit knows its distance', noUnison);
  check('no drum ratios → no drum events (a toggle-off program is today’s)', drumEventsFromIndex(indexes[0], new Float32Array(indexes[0].tones.length)).length === 0);
}

console.log('\n  Avery’s lab sound');
{
  const at = (layer, dev, freq = 440) => drumHitSpec({ freq, layer, dev });
  const b = at('B', 15);
  check('folded under 243 Hz, then the layer kit: A −2, B −1, C +1, D +2 octaves',
    Math.abs(at('A', 20).freq * 4 - 220) < 1e-9 && Math.abs(b.freq * 2 - 220) < 1e-9 && Math.abs(at('C', 20).freq - 440) < 1e-9 && Math.abs(at('D', 20).freq - 880) < 1e-9);
  check('just outside the window rings 428 ms, at 50¢ 98 ms, near ratios held open by the curve',
    Math.abs(b.decay - 0.428) < 1e-9 && Math.abs(at('B', 50).decay - 0.098) < 1e-9 && at('B', 32.5).decay > (0.428 + 0.098) / 2);
  check('2.2 ms attack, 8-semitone skin over 13 ms, slap 35.5 ms at 11.6× pitch, filter open',
    Math.abs(b.attack - 0.0022) < 1e-9 && Math.abs(b.blipRatio - 2 ** (8 / 12)) < 1e-9 && Math.abs(b.blip - 0.013) < 1e-9 &&
    Math.abs(b.noiseSeconds - 0.0355) < 1e-9 && Math.abs(b.noiseHz - b.freq * 11.6) < 1e-9 && b.lpHz === Infinity);
  check('drums sit at the lab’s 2 : 0.7 against the row peak', Math.abs(DRUM_PEAK - 0.16 * 2 / 0.7) < 1e-12);
  const beat = createAnchorGrid({ period: 0.5, origin: 0 });
  check('accents: downbeat 1, beat .8, 8th .6, 16th .45, off-grid .35 — scaled by 0.74',
    drumAccent(0, beat) === 1 && Math.abs(drumAccent(0.5, beat) - (1 - 0.74 * 0.2)) < 1e-9 && Math.abs(drumAccent(0.25, beat) - (1 - 0.74 * 0.4)) < 1e-9 &&
    Math.abs(drumAccent(0.125, beat) - (1 - 0.74 * 0.55)) < 1e-9 && Math.abs(drumAccent(0.06, beat) - (1 - 0.74 * 0.65)) < 1e-9 && drumAccent(0.3, null) === 1);
}

console.log('\n  The flam guard');
{
  const g = createFlamGuard(68);
  const seq = [0, 0.05, 0.12, 0.12, 1, 0.99].map(t => g.strike(t));
  check('first full; 50 ms later plain; 70 ms after that full; the same instant plain', seq[0] && !seq[1] && seq[2] && !seq[3]);
  check('a hit booked out of order is measured against the nearest earlier one', seq[4] && seq[5]);
  const z = createFlamGuard(0);
  check('guard 0 strikes everything full', z.strike(1) && z.strike(1));
}

console.log('\n  At speed (2026-12-02)');
{
  const g = createFlamGuard(68);
  for (let i = 0; i < 20; i++) g.strike(i * 0.05);
  check('the guard measures the sky’s drum rate over the last second', Math.abs(g.rate(0.99) - 20) < 1e-9 && g.rate(5) === 0, `${g.rate(0.99)} hits/s`);
  const lone = createFlamGuard(68);
  check('a per-hit guard overrides the default', lone.strike(0) && lone.strike(0.03, 20) && !lone.strike(0.04, 20) === true);
  const step = p => createAnchorGrid({ period: p, origin: 0 });
  check('the guard is 0.4 × the tapped slot, inside [20, 68] ms; no beat → 68',
    Math.abs(drumGuardMs(step(0.5)) - 50) < 1e-9 && drumGuardMs(step(1)) === 68 && drumGuardMs(step(0.2)) === 20 && drumGuardMs(null) === 68);
  const lab = drumHitSpec({ freq: 440, layer: 'B', dev: 15 }), slow = drumHitSpec({ freq: 440, layer: 'B', dev: 15, rate: 8 });
  check('rate 0 or a slow sky is the lab sound', lab.decay === slow.decay && lab.freq === slow.freq && Math.abs(slow.decay - 0.428) < 1e-9);
  const busy = drumHitSpec({ freq: 440, layer: 'B', dev: 15, rate: 20 });
  check('a busy sky cuts each decay to 4 / rate', Math.abs(busy.decay - 0.2) < 1e-9, `${busy.decay * 1000} ms at 20 hits/s`);
  check('…never under 40 ms, and never longer than the lab’s own decay',
    Math.abs(drumHitSpec({ freq: 440, layer: 'B', dev: 15, rate: 200 }).decay - 0.04) < 1e-9 && Math.abs(drumHitSpec({ freq: 440, layer: 'B', dev: 50, rate: 10 }).decay - 0.098) < 1e-9);
  check('the fold lift: none to 8 hits/s, an octave by 24, halfway (log) between', drumLift(8) === 0 && drumLift(24) === 1 && drumLift(100) === 1 && Math.abs(drumLift(Math.sqrt(8 * 24)) - 0.5) < 1e-9);
  check('at full lift each drum flips up one octave; the layer kit is kept',
    Math.abs(drumHitSpec({ freq: 440, layer: 'A', dev: 20, rate: 24 }).freq - 110) < 1e-9 && Math.abs(drumHitSpec({ freq: 440, layer: 'D', dev: 20, rate: 24 }).freq - 1760) < 1e-9);
  check('…and a pitch the raised ceiling still clears stays put', Math.abs(drumHitSpec({ freq: 200, layer: 'C', dev: 20, rate: 24 }).freq - 400) < 1e-9);
}

// A row player with a stub AudioContext: enough to book and strike drums through the real methods.
function stubCtx() {
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime(v) { if (!(v > 0)) throw new Error('exp ramp to 0'); }, setTargetAtTime() {}, cancelScheduledValues() {} });
  const log = { started: 0, noise: 0, sources: [] };
  const node = kind => {
    const n = { connect: x => x, disconnect() {}, gain: param(), frequency: param(), detune: param(), Q: param(), type: '', onended: null, buffer: null };
    if (kind === 'src') Object.assign(n, { start() { log.started++; }, stop() {}, setPeriodicWave() {} });
    return n;
  };
  const ctx = {
    currentTime: 0, sampleRate: 48000, log,
    createGain: () => node(), createBiquadFilter: () => node(), createPeriodicWave: () => ({}),
    createOscillator: () => { const n = node('src'); log.sources.push(n); return n; },
    createBufferSource: () => { const n = node('src'); log.noise++; log.sources.push(n); return n; },
    createBuffer: (c, len) => ({ getChannelData: () => new Float32Array(len) }),
  };
  return ctx;
}
function stubPlayer(gate = null, beat = null) {
  const player = Object.create(SpatialGridRowPlayer.prototype), ctx = stubCtx();
  Object.assign(player, { ctx, rowFundamental: true, stats: {}, telemetry: null, parked: false, voiceBudget: 1e9, logicalVoiceCount: 0, stars: new Map(),
    drumBatch: [], flamGuard: createFlamGuard(), drumBeat: null, _startVoice() {} });
  player.setGate(gate); player.setDrumBeat(beat);
  return player;
}

console.log('\n  The row scheduler');
{
  const ix = indexes[1], dist = drumDistances(ix, 0, MAJOR);
  const program = programFromIndex(ix, toneMask(ix, 0, MAJOR), { selectionKey: 'x' });
  program.drums = drumEventsFromIndex(ix, dist);
  const rate = 1500, seconds = 4, cycle = ix.grid / rate;
  const book = (gate, p = program) => {
    const player = stubPlayer(gate);
    const deck = { program: p, lastToneByLayer: new Map(), cursorCycle: 0, cursorEvent: 0, drumCycle: 0, drumEvent: 0, startTime: 0 };
    player._scheduleDeck(deck, 0, seconds, 0, rate);
    return { player, deck, batch: player.drumBatch };
  };
  const open = book(null), perCycle = program.drums.reduce((n, e) => n + e.hits.length, 0);
  const expected = Math.floor(seconds / cycle) * perCycle + program.drums.filter(e => e.tick / rate + Math.floor(seconds / cycle) * cycle <= seconds).reduce((n, e) => n + e.hits.length, 0);
  check('every drum onset up to the horizon is booked, across the loop wrap', open.batch.length === expected && expected > perCycle, `${open.batch.length} hits in ${seconds} s (cycle ${cycle.toFixed(2)} s)`);
  const beat = createAnchorGrid({ period: 0.5, origin: 0.01 }), g1 = createRhythmGate(beat, 1);
  const gated = book(g1);
  check('GRIP 1: only on-anchor drum hits are booked', gated.batch.length > 0 && gated.batch.every(h => g1(h.when, h.hit.rawFraction) === 1) && gated.batch.length < open.batch.length, `${gated.batch.length} of ${open.batch.length}`);
  const noTones = { ...program, events: [], seedTable: [] };
  check('a star whose chord gives it no tones still drums', book(null, noTones).batch.length === open.batch.length);
  const plain = { ...program }; delete plain.drums;
  check('a program without drums books none (toggle off = today)', book(null, plain).batch.length === 0);
  const deck = { program, lastToneByLayer: new Map(), cursorCycle: 0, cursorEvent: 0, drumCycle: 0, drumEvent: 0, startTime: 0 };
  const p2 = stubPlayer(); p2._syncCursor(deck, ix.grid * 3 + program.drums[2].tick);
  check('a deck installed mid-cycle starts its drums at the boundary', deck.drumCycle === 3 && deck.drumEvent === 2);

  // strike
  const player = stubPlayer(null, beat), star = { id: ix.grid, visualLives: [], visualAttacks: [] };
  player.stars.set(ix.grid, star);
  const sorted = [...open.batch].reverse();   // out of order on purpose: the batch is struck in time order
  player.drumBatch = sorted.map(h => ({ ...h, deck: { program, gain: {} } }));
  player._strikeDrums(0);
  const n = open.batch.length, struck = player.stats.drums || 0, plainHits = player.stats.drumsPlain || 0;
  check('every booked hit strikes, in time order', struck === n);
  check('the flam guard strikes some plain: no slap source for them', plainHits > 0 && player.ctx.log.noise === n - plainHits, `${plainHits} plain of ${n}`);
  const charged = player.logicalVoiceCount;
  for (const s of player.ctx.log.sources) s.onended?.();
  check('drums charge the voice budget and give it all back', charged > 0 && player.logicalVoiceCount === 0, `${charged} sources at once`);

  // the light: a drum pulses its star and its rhythm's bloom node, and never reaches the constellation
  check('every drum hit lights its star, marked as a drum, coloured by its ratio', star.visualAttacks.length === n && star.visualLives.length === n &&
    star.visualAttacks.every(a => a.drum && a.frequencyHz > 0 && a.strength > 0) && star.visualAttacks.some(a => a.ownerKey));
  const first = Math.min(...star.visualAttacks.map(a => a.when));
  player.enabled = true; player.ctx.currentTime = first + 0.01;
  star.visualAttacks.push({ when: first + 0.005, strength: 1, ownerKey: null, frequencyHz: 330, harmonyKey: 'x' });   // a tone beside them
  const lit = player.visualState().find(v => v.id === ix.grid);
  check('the star glows and pulses on a drum', !!lit && lit.voices > 0 && lit.pulse > 0 && lit.sources.length > 0);
  const reached = player.reachedAttacks(first - 1).attacks;
  check('the constellation hears the tone and none of the drums', reached.length === 1 && reached[0].hz === 330);
  const tight = stubPlayer(); tight.voiceBudget = 3; tight.stars.set(ix.grid, { id: ix.grid, visualLives: [], visualAttacks: [] });
  tight.drumBatch = open.batch.slice(0, 20).map(h => ({ ...h, deck: { program, gain: {} } }));
  tight._strikeDrums(0);
  check('a full budget refuses drums instead of overrunning', (tight.stats.drumBudgetMisses || 0) > 0 && tight.logicalVoiceCount <= 3);
  const parked = stubPlayer(); parked.parked = true; parked.stars.set(ix.grid, star);
  parked.drumBatch = open.batch.slice(0, 5).map(h => ({ ...h, deck: { program, gain: {} } }));
  parked._strikeDrums(0);
  check('parked rows: no drums', !parked.stats.drums && parked.ctx.log.started === 0);
  check('drum pitch follows the row register', Math.abs(culledGridRowFrequency(1.5) - 330) < 1e-9);
}

console.log('\n  The Conductor');
{
  const said = [];
  const c = createConductor({ hooks: { harmony() {}, play() {}, rhythm() {}, beat() {}, audioTime: ms => ms / 1000, drums: on => said.push(on) }, midiRequest: null, rhythmMidiRequest: null });
  c.setDrums(true);
  check('DRUMS cannot switch on without RHYTHM', c.drums === false && said.length === 0);
  await c.setRhythm(true);
  c.setDrums(true);
  check('with RHYTHM on it does, and says so', c.drums === true && said.join() === 'true');
  await c.setRhythm(false);
  check('RHYTHM off takes DRUMS off too', c.drums === false && said.join() === 'true,false');
}

console.log('\n  Wiring');
{
  const flight = readFileSync(new URL('../flight-view.js', import.meta.url), 'utf8');
  const audio = readFileSync(new URL('../audio/cosmos-audio.js', import.meta.url), 'utf8');
  const panel = readFileSync(new URL('../ui/conductor-panel.js', import.meta.url), 'utf8');
  check('drums only in a locked groove, carried by the selection key', /drumsActive = \(\) => conductor\.drums && currentRhythm\(\)\.locked/.test(flight) && /harmonicSelectionKey\(root, policy, ROW_CONSONANCE_CENTS\) \+ \(drumsActive\(\) \? DRUM_KEY : ''\)/.test(flight));
  check('index programs get their drums from the same chord', /state\.program\.drums = drumEventsFromIndex\(state\.index, drumDistances\(state\.index, root\.cents, policy\)\)/.test(flight));
  check('constellations never see the drum key', /constellation\.admit\(feed\.attacks\.slice\(i, j\), harmonyOfKey\(rowSelectionKey\)\)/.test(flight) && /selectionKey: harmonyOfKey\(selectionKey\)/.test(flight));
  check('the accents read the tapped beat', /setDrumBeat\(rhythmBeat\)/.test(audio));
  check('the panel switches DRUMS', /conductor\.setDrums\(!conductor\.drums\)/.test(panel));
}

console.log(`\n${PASS ? '✓ ALL PASS' : '✗ FAILURES'}`);
process.exit(PASS ? 0 : 1);
