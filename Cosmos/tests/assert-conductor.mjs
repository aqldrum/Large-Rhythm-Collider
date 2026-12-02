// assert-conductor.mjs — HARMONY end to end short of the browser: ports, the Conductor's state, the engine's override of
// the walk, the thin-place modulation, the panel's words, the chord's name.
import { readFileSync } from 'node:fs';
import { createConductor } from '../conduct/conductor.js';
import { ALL_INPUTS, createMidiIn } from '../conduct/midi-in.js';
import { chordCoverage, planConductShift } from '../conduct/conduct-modulation.js';
import { conductLabel, chordLabel, noteName } from '../ui/chord-label.js';
import { conductorText } from '../ui/conductor-panel.js';
import { signedCircularCentsDistance, bedTargetsForPolicy, harmonyPolicyDefinitionKey, normalizeHarmonyPolicy, HARMONY_SOURCES } from '../audio/harmony-policy.js';
import * as audio from '../audio/cosmos-audio.js';

let PASS = true;
const check = (label, ok, detail = '') => { if (!ok) PASS = false; console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`); };
console.log('═══ CONDUCTOR — assertions ═══');

const port = (id, name) => ({ id, name, state: 'connected', onmidimessage: null });
function fakeAccess(...ports) { return { inputs: new Map(ports.map(p => [p.id, p])), onstatechange: null }; }
const on = (p, note, t, vel = 90) => p.onmidimessage?.({ data: [0x90, note, vel], timeStamp: t });
const off = (p, note, t) => p.onmidimessage?.({ data: [0x80, note, 0], timeStamp: t });

console.log('\n  Ports');
{
  const keys = port('k', 'Keystation'), pads = port('p', 'MPD'), iac = port('i', 'IAC Driver Bus 1'), got = []; let sending = null, lost = 0;
  const access = fakeAccess(keys, pads, iac), midi = createMidiIn({ request: async () => access, onMessage: (d, t, p) => got.push(p.id), onLost: () => lost++, sendingTo: () => sending });
  check('nothing is heard before it is enabled', !midi.enabled && keys.onmidimessage === null);
  check('enabling hears every keyboard and no virtual bus', (await midi.enable()).ok && midi.heard().join() === 'Keystation,MPD' && iac.onmidimessage === null);
  on(keys, 60, 1); on(pads, 36, 2); check('messages carry their port', got.join() === 'k,p');
  midi.choose('i'); on(iac, 60, 3); check('a bus is heard when it is chosen by name, and only it', got.join() === 'k,p,i' && keys.onmidimessage === null);
  sending = 'IAC Driver Bus 1'; on(iac, 60, 4);
  check('…but never while Cosmos is sending to it (the sky would conduct itself)', got.length === 3 && midi.heard().length === 0 && midi.inputs().find(i => i.id === 'i').blocked);
  sending = null; on(iac, 60, 5); check('…and again once it is not', got.length === 4);
  midi.choose(ALL_INPUTS); const before = lost; access.inputs.delete('k'); access.onstatechange();
  check('an unplugged keyboard is let go of, and reported', midi.heard().join() === 'MPD' && lost === before + 1 && keys.onmidimessage === null);
  access.inputs.set('k2', port('k2', 'Keystation 2')); access.onstatechange();
  check('one plugged in later is heard', midi.heard().join() === 'MPD,Keystation 2');
  check('an unknown choice falls back to all', midi.choose('nope') === ALL_INPUTS);
  midi.disable(); check('disabled, every port is released', [...access.inputs.values()].every(p => p.onmidimessage === null));
  check('refusal and absence say so', (await createMidiIn({ request: async () => { throw new Error('no'); } }).enable()).reason.includes('refused') && (await createMidiIn({}).enable()).ok === false);
}

console.log('\n  The Conductor');
{
  const keys = port('k', 'Keystation'), log = []; let t = 0; const timers = new Map(); let next = 1;
  const make = request => createConductor({ midiRequest: request, now: () => t, setTimer: (fn, ms) => { timers.set(next, { fn, at: t + ms }); return next++; }, clearTimer: id => timers.delete(id),
    hooks: { harmony: x => log.push(`harmony ${x}`), play: c => log.push(`play ${c.pcs.join('.')}`) } });
  const run = to => { for (;;) { const due = [...timers].filter(([, v]) => v.at <= to).sort((a, b) => a[1].at - b[1].at)[0]; if (!due) break; t = due[1].at; timers.delete(due[0]); due[1].fn(); } t = to; };
  const c = make(async () => fakeAccess(keys));
  await c.setHarmony(true);
  check('on: ports open, the sky told, nothing played', c.harmony && log.join() === 'harmony true');
  t = 1000; on(keys, 57, 1000); t = 1004; on(keys, 60, 1004); t = 1009; on(keys, 64, 1009); run(1060);
  check('not before the gesture settles', log.length === 1);
  run(1075); check('then once, with nobody polling', log.slice(1).join() === 'play 0.4.9' && timers.size === 0);
  off(keys, 57, 1200); off(keys, 60, 1200); off(keys, 64, 1200); run(4000);
  check('it latches', log.length === 2 && c.chord.pcs.join() === '0,4,9');
  t = 5000; on(keys, 48, 5000); on(keys, 52, 5002); on(keys, 55, 5003); run(5100);
  check('the next chord', log.at(-1) === 'play 0.4.7');
  t = 6000; on(keys, 50, 6000); on(keys, 53, 6001); on(keys, 57, 6002);
  await c.setHarmony(false); run(7000);
  check('off mid-gesture: nothing more is played, the chord is forgotten, ports closed', log.at(-1) === 'harmony false' && !log.includes('play 2.5.9') && c.chord === null && keys.onmidimessage === null && timers.size === 0);
  const no = make(async () => { throw new Error('denied'); });
  check('a refusal leaves it off and says why', (await no.setHarmony(true)) === false && !no.harmony && /refused/.test(no.note));
  let grant; const slow = make(() => new Promise(r => { grant = r; })), k2 = port('k', 'K'); log.length = 0;
  const asking = slow.setHarmony(true); check('while the browser asks, it is pending, not on', slow.pending && !slow.harmony);
  await slow.setHarmony(false); grant(fakeAccess(k2)); await asking;
  check('leaving while the browser asks never turns it on behind the player\'s back', !slow.harmony && !log.includes('harmony true') && k2.onmidimessage === null);
}

console.log('\n  The engine');
{
  const chord = (pcs, bassPc) => ({ pcs, bassPc, notes: [], velocity: 1 });
  audio.setModulation(false); audio.setFundamentalOffset(0);
  const walkKey = harmonyPolicyDefinitionKey(audio.currentHarmonyPolicy()), solved = audio.currentSolvedRoot();
  check('off, a chord is ignored', audio.conductPlay(chord([0, 4, 7], 0)) === false && harmonyPolicyDefinitionKey(audio.currentHarmonyPolicy()) === walkKey);
  audio.setConductHarmony(true);
  check('on with nothing played yet, the sky is untouched', harmonyPolicyDefinitionKey(audio.currentHarmonyPolicy()) === walkKey && audio.currentSkyRoot().rootKey === solved.rootKey && !audio.currentConduct().active);
  audio.conductPlay(chord([0, 4, 7], 0));
  const p = audio.currentHarmonyPolicy();
  check('a chord becomes the policy, rooted on its bass: C is 300¢ above the sky\'s A', p.source === HARMONY_SOURCES.CONDUCT && p.targets.join() === '0,400,700' && audio.currentSkyRoot().cents === 300);
  check('the same policy object until the chord changes (the keys cached on it stay cached)', audio.currentHarmonyPolicy() === p && audio.currentSkyRoot().rootKey === audio.currentSkyRoot().rootKey);
  check('the walk and the solved root go on underneath, unread', harmonyPolicyDefinitionKey(audio.currentWalkPolicy()) === walkKey && audio.currentSolvedRoot().rootKey === solved.rootKey);
  check('R is inert: the frame is the chord', audio.forceRootChange() === null);
  check('the sky chord says what was played', audio.currentSkyChord().source === 'conduct' && chordLabel({ chord: audio.currentSkyChord(), modulationOn: true, fundamentalCents: 37 }).text === 'C');
  const rootOf = () => audio.currentSkyRoot().cents, sounds = tone => tone + audio.currentFundamental().cents;
  audio.setFundamentalOffset(-137);
  check('PITCH moves the frame, so what sounds stays where it was played', Math.abs(signedCircularCentsDistance(sounds(rootOf()), 300)) < 1e-6, `root ${rootOf()}¢ + ${audio.currentFundamental().cents}¢`);
  audio.setFundamentalOffset(0);
  audio.setModulation(true); audio.setConductShift(-250.5);
  check('a modulation moves the frame the other way', Math.abs(signedCircularCentsDistance(rootOf() - 250.5, 300)) < 1e-6 && audio.currentConduct().modulationCents === -250.5);
  audio.setModulation(false); check('…and MODULATION off takes it back out', audio.currentConduct().modulationCents === 0 && rootOf() === 300);
  audio.conductPlay(chord([2, 5, 9, 0], 2)); check('the next chord replaces it', audio.currentHarmonyPolicy().targets.join() === '0,300,700,1000' && rootOf() === 500);
  audio.conductPlay(chord([2, 5, 9, 0], 5)); check('an inversion keeps its pitches on a new frame', rootOf() === 800 && audio.currentHarmonyPolicy().targets.join() === '0,400,700,900');
  audio.setConductHarmony(false);
  check('off, the walk is back as it was', harmonyPolicyDefinitionKey(audio.currentHarmonyPolicy()) === walkKey && audio.currentSkyRoot().rootKey === solved.rootKey && audio.setConductShift(5) === false);
  const pol = t => normalizeHarmonyPolicy({ source: 'conduct', chordId: 'x', chordTargets: t });
  check('the bed voices a played chord whole to six notes, and a wider cluster as a scale', bedTargetsForPolicy(pol([0, 200, 400, 500, 700, 1000])).length === 6 && bedTargetsForPolicy(pol([0, 100, 200, 400, 500, 700, 900, 1100])).length === 3);
  check('the walk\'s and the scales\' beds are unchanged', bedTargetsForPolicy(normalizeHarmonyPolicy({ chordTargets: [0, 200, 400, 700, 1000] })).length === 5 && bedTargetsForPolicy(normalizeHarmonyPolicy({ source: 'scale', scaleId: 'diatonic-major' })).length === 3);
}

console.log('\n  A thin place');
{
  const full = [[0, 300, 700], [0, 400, 700]], plan = planConductShift({ stars: full, pcs: [9, 0, 4] });
  check('a chord that is all here moves nothing', plan === null && chordCoverage(full, [9, 0, 4], 0).covered === 3);
  const thin = [[50, 350, 750]], p = planConductShift({ stars: thin, pcs: [9, 0, 4] });
  check('one that is not glides the shortest way to where it is', p && p.covered === 3 && p.before === 0 && p.modulationCents === -50);
  check('PITCH is allowed for', planConductShift({ stars: thin, pcs: [9, 0, 4], fundamentalCents: -50 }) === null);
  check('nowhere better, no move', planConductShift({ stars: [[0]], pcs: [9, 0, 4] }) === null && planConductShift({ stars: [], pcs: [9] }) === null);
  // the plain search, star by star over every detune, agrees on how much can be covered
  const rand = (seed => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; })(5); let agree = 0, moved = 0;
  for (let k = 0; k < 60; k++) {
    const stars = Array.from({ length: 1 + Math.floor(rand() * 3) }, () => Array.from({ length: 2 + Math.floor(rand() * 4) }, () => rand() * 1200)), pcs = [0, 3, 7, 10].map(x => (x + k) % 12), f = rand() * 300 - 150;
    const got = planConductShift({ stars, pcs, fundamentalCents: f }), now = chordCoverage(stars, pcs, f).covered; let bestPossible = now;
    for (const c of stars.flat()) for (const pc of pcs) bestPossible = Math.max(bestPossible, chordCoverage(stars, pcs, (pc - 9) * 100 - c).covered);
    if (got) { moved++; if (chordCoverage(stars, pcs, f + got.modulationCents).covered >= bestPossible && Math.abs(got.modulationCents) <= 600.05) agree++; } else if (bestPossible === now) agree++;
  }
  check('it covers as much as any detune can, over 60 random thin fields', agree === 60 && moved > 20, `${agree}/60, ${moved} moved`);
}

console.log('\n  Words and names');
{
  const base = { harmony: true, pending: false, note: '', chord: null, inputs: [{ id: 'k', name: 'K', bus: false }], heard: ['K'] };
  check('off, asking, refused', conductorText({ ...base, harmony: false }).state === 'OFF' && conductorText({ ...base, harmony: false, pending: true }).state === 'ASKING' && conductorText({ ...base, harmony: false, note: 'MIDI access was refused.' }).warn);
  check('no keyboard, only a bus, the blocked bus', /Plug one in/.test(conductorText({ ...base, inputs: [], heard: [] }).line) && /choose it below/.test(conductorText({ ...base, inputs: [{ id: 'i', name: 'IAC', bus: true }], heard: [] }).line) &&
    /sending MIDI to that port/.test(conductorText({ ...base, inputs: [{ id: 'i', name: 'IAC', bus: true, blocked: true }], heard: [], choice: 'i' }).line));
  check('listening, then the chord', conductorText(base).sub === 'listening' && conductorText({ ...base, chord: { pcs: [0, 4, 7], bassPc: 0, notes: [60, 64, 67] } }).line === 'C4  E4  G4');
  check('names: root position, slash, no name', conductLabel([9, 0, 4], 9).text === 'A MIN' && conductLabel([0, 4, 9], 0).text === 'A MIN /C' && conductLabel([0, 1, 2], 0).text === 'C D♭ D' && noteName(69) === 'A4' && noteName(57) === 'A3');
  check('a symmetric chord is named from its bass', conductLabel([0, 3, 6, 9], 6).root === 'F♯' && conductLabel([0, 4, 8], 4).root === 'E');
  check('C6 and Am7 are told apart by the bass', conductLabel([0, 4, 7, 9], 0).text === 'C 6' && conductLabel([0, 4, 7, 9], 9).text === 'A MIN7');
}

console.log('\n  The worker and the swap');
{
  const posted = []; globalThis.self = { postMessage: (m, transfer) => posted.push({ m: structuredClone(m, { transfer: transfer || [] }) }) };
  await import('../workers/cull2-program-worker.js');
  const { gridRatioOwnerSolve } = await import('../engine/grid-core.js'), { toneMask } = await import('../conduct/onset-index.js'), { programFromIndex } = await import('../conduct/index-program.js');
  const { SpatialGridRowPlayer } = await import('../audio/spatial-grid-row-player.js'), { ROW_SWITCH_TICKS } = await import('../audio/cosmos-grid-audio-core.js');
  const solve = gridRatioOwnerSolve(5040);
  self.onmessage({ data: { id: 1, op: 'index', grid: 5040, ratioOwners: solve.ratioOwners } });
  self.onmessage({ data: { id: 2, grid: 5040, ratioOwners: solve.ratioOwners, selectedFractions: ['3/2'], selectionKey: 'x' } });
  self.onmessage({ data: { id: 3, op: 'index', grid: 5040, ratioOwners: [] } });
  const ix = posted[0].m.result, program = programFromIndex(ix, toneMask(ix, 0, normalizeHarmonyPolicy({ chordTargets: [0, 700] })), { selectionKey: 'x', generation: 1 });
  check('an index crosses the worker boundary whole and plays', ix.grid === 5040 && ix.ownerOfFraction instanceof Map && program.events.length > 0 && program.selectedTones.every(t => t.ownerKey));
  check('compiling is unchanged, and a bad request answers with its error', posted[1].m.result.programKey === 'grid:5040|x|g:0' && !!posted[2].m.error);
  const boundary = ticks => {
    const player = Object.create(SpatialGridRowPlayer.prototype);
    Object.assign(player, { ctx: { currentTime: 0 }, stars: new Map([[5040, { active: true, currentDeck: null, pending: null }]]), _applyPose() {}, switchTicks: ROW_SWITCH_TICKS });
    if (ticks) player.setSwitchTicks(ticks);
    player.setField([{ id: 5040, program }], 100.4);
    return player.stars.get(5040).pending.boundaryTick;
  };
  check('a swap lands on the next whole tick while conducting, on sixteen otherwise', boundary(1) === 101 && boundary(0) === 112);
  delete globalThis.self;
}

console.log('\n  Flight wiring');
{
  const flight = readFileSync(new URL('../flight-view.js', import.meta.url), 'utf8');
  check('the root solver reads the sky\'s own frame, never a played chord', flight.includes('const rootHarmonyPolicy = currentWalkPolicy();') && !flight.includes('rootPolicyStableKey(currentHarmonyPolicy())') && flight.includes('const currentRoot = currentSolvedRoot();'));
  check('nothing is indexed unless HARMONY or RHYTHM is on, and off lets every index go', flight.includes('const wantsIndexes = () => conductor.harmony || conductor.rhythm;') && flight.includes('if (wantsIndexes()) requestOnsetIndex(') && flight.includes('z._rowAudio.index = z._rowAudio.indexError = null'));
  check('leaving the flight switches it off', /export function stopFlight\(\) \{\s+if \(!started && !pool\) return;\s+conductor\.setHarmony\(false\);/.test(flight));
}
console.log(PASS ? '\nALL PASS' : '\nFAILURES');
process.exit(PASS ? 0 : 1);
