// Assertions for the Low-tier AUDIO DIET (2026-11-26, field report: a Ryzen 5 3500U / Vega 8 / 8 GB laptop
// overloaded on audio at Low). Three audio-thread budgets the quality tier now owns:
//   • rowActiveStars — the row player's voice ceiling follows the live active-star count;
//   • parkMutedEngine — at a MIX end the muted side builds no audio nodes (rows: ghost notes that still
//     expose, light and send MIDI; bed: no voices), and comes back when the knob moves;
//   • reverb 'shared' — one short room for rows, bed and lead instead of the two long ones, with the idle
//     convolvers fully unwired.
// Runs against a recording mock AudioContext (Node has no Web Audio).
import { SpatialGridRowPlayer, ghostVoiceHandle, rowVoiceBudget } from '../audio/spatial-grid-row-player.js';
import { getRecipe } from '../../Audio/voices/recipes.js';

let PASS = true;
const check = (name, ok, detail = '') => {
  PASS = PASS && ok;
  console.log(`  ${ok ? '✓' : '✗ FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ── a recording mock AudioContext: every node, its outgoing connections, every param call ──
function makeParam(value = 0) {
  const p = { value, calls: [] };
  for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime', 'cancelScheduledValues', 'cancelAndHoldAtTime'])
    p[m] = (...a) => { p.calls.push([m, ...a]); if (m !== 'cancelScheduledValues' && m !== 'cancelAndHoldAtTime') p.value = a[0]; return p; };
  return p;
}
function makeCtx() {
  const nodes = [];
  const makeNode = (kind) => {
    const n = {
      kind, outs: [], started: null,
      connect(d) { this.outs.push(d); return d; },
      // Real Web Audio semantics: disconnect() drops every output, disconnect(d) only the edge to d.
      disconnect(d) { this.outs = d === undefined ? [] : this.outs.filter(o => o !== d); },
      start(t) { this.started = t; }, stop() {}, setPeriodicWave() {}, setPosition() {}, setOrientation() {},
    };
    const proxy = new Proxy(n, { get(t, prop) { if (prop in t || typeof prop === 'symbol' || prop === 'then') return t[prop]; if (/^on/.test(prop)) return null; t[prop] = makeParam(0); return t[prop]; } });
    nodes.push(proxy); return proxy;
  };
  const base = {
    currentTime: 0, sampleRate: 48000, state: 'running', nodes, resume() {}, close() {},
    createBuffer: (ch, len) => ({ length: len, numberOfChannels: ch, getChannelData: () => new Float32Array(len) }),
    createPeriodicWave: () => ({}),
  };
  base.destination = makeNode('destination');
  base.listener = makeNode('listener');
  return new Proxy(base, { get(t, prop) { if (prop in t || typeof prop === 'symbol') return t[prop]; if (typeof prop === 'string' && prop.startsWith('create')) return () => makeNode(prop.slice(6)); return undefined; } });
}
const inputsOf = (ctx, node) => ctx.nodes.filter(n => n.outs.includes(node));

console.log('═══ COSMOS AUDIO DIET — Low-tier audio budgets ═══');

console.log('\n[1] Row voice ceiling follows the tier\'s active-star count');
{
  const ctx = makeCtx();
  const player = new SpatialGridRowPlayer(ctx, ctx.createGain(), null, null, null, role => getRecipe('classic', role));
  check('a fresh player keeps today\'s ceiling (20 stars → 160)', player.voiceBudget === rowVoiceBudget(20) && player.voiceBudget === 160);
  check('setActiveStarLimit(8) → 64 (the historical ceiling)', player.setActiveStarLimit(8) === 64 && player.debugState().budget === 64);
  player._claimToneVoice = () => true;
  const deck = () => ({ program: { grid: 7, repeatCull: true }, voices: new Map(), handles: new Set(), lastToneByLayer: new Map() });
  player.setActiveStarLimit(1);   // 8 slots
  for (let d = 0; d < 3; d++) { const k = deck(); for (const layer of ['A', 'B', 'C', 'D']) player._startVoice(k, { layer, rawRatio: 1, fraction: '1/1', rawFraction: '1/1' }, 0); }
  check('a 1-star ceiling admits 8 of 12 attacks and counts the other 4 as budget misses',
    player.logicalVoiceCount === 8 && player.stats.budgetMisses === 4, `${player.logicalVoiceCount} live, ${player.stats.budgetMisses} misses`);
}

console.log('\n[2] Parked rows: ghost notes — the bookkeeping without the nodes');
{
  const ctx = makeCtx();
  const midi = [];
  const player = new SpatialGridRowPlayer(ctx, ctx.createGain(), null, { note: (hz, when, sec) => midi.push({ hz, when, sec }) }, null, role => getRecipe('classic', role));
  player._claimToneVoice = () => true;
  const k = { program: { grid: 7, repeatCull: true }, voices: new Map(), handles: new Set(), lastToneByLayer: new Map(), centsByFraction: new Map([['1/1', 0]]) };
  check('setParked(true) → parked', player.setParked(true) === true && player.debugState().parked === true);
  const oscBefore = ctx.nodes.filter(n => n.kind === 'Oscillator').length;
  player._startVoice(k, { layer: 'A', rawRatio: 1, fraction: '1/1', rawFraction: '1/1' }, 0);
  const oscAfter = ctx.nodes.filter(n => n.kind === 'Oscillator').length;
  const ghost = k.voices.get('A')?.handle;
  check('a parked attack builds no oscillator', oscAfter === oscBefore, `${oscAfter - oscBefore} built`);
  check('…but is a live voice: budget charged, tone recorded for exposure, MIDI sent',
    ghost?.ghost === true && player.logicalVoiceCount === 1 && player.soundedTones.has('1/1') && midi.length === 1);
  await sleep(750);   // a full row note is ~0.55 s (0.46 s hold + release); the ghost frees on that schedule
  check('the ghost completes on its own and frees its slot (no leak)', player.logicalVoiceCount === 0 && !k.handles.has(ghost) && !k.voices.has('A'));
  player.setParked(false);
  player._startVoice(k, { layer: 'A', rawRatio: 1, fraction: '1/1', rawFraction: '1/1' }, 0);
  check('unparked, the next attack builds a real voice again', ctx.nodes.filter(n => n.kind === 'Oscillator').length === oscAfter + 1 && !k.voices.get('A').handle.ghost);
}
{
  const ctx = { currentTime: 0 };
  let done = 0;
  const h = ghostVoiceHandle(ctx, 1, 10);
  h.onComplete(() => done++);
  h.release(0, 0.02);
  await sleep(80);
  check('a released ghost completes at its release, not its full length', done === 1);
  h.stop(0); h.release(0);
  await sleep(20);
  check('…exactly once', done === 1);
}

console.log('\n[3] The row player\'s reverb route — crossfaded (2026-11-27)');
{
  const ctx = makeCtx();
  const out = ctx.createGain();
  const player = new SpatialGridRowPlayer(ctx, out, null, null, null, role => getRecipe('classic', role));
  const { highpass, ownIn, convolver, wet, send } = player.reverb;
  const at = t => { ctx.currentTime = t; player.tick(t, t + 0.25, 0, 0); };
  const lastCall = node => node.gain.calls[node.gain.calls.length - 1];
  check('born on its own room: highpass → ownIn → convolver → wet → output',
    highpass.outs.includes(ownIn) && ownIn.outs.includes(convolver) && convolver.outs.includes(wet) && wet.outs.includes(out));
  const shared = ctx.createGain();
  player.setReverbRoute(shared);
  check('routed to a shared room: highpass → send → shared input, the send fading IN (not stepped)',
    highpass.outs.includes(send) && send.outs.length === 1 && send.outs[0] === shared &&
    lastCall(send)?.[0] === 'setTargetAtTime' && player.debugState().reverb === 'shared');
  check('…while the own room keeps its output wired (its tail rings out) and only its INPUT fades',
    convolver.outs.includes(wet) && wet.outs.includes(out) && lastCall(ownIn)?.[0] === 'setTargetAtTime' && lastCall(ownIn)[1] === 0);
  at(4.9);
  check('still ringing just before the 5 s tail is over', player.roomWired.own && convolver.outs.length === 1);
  at(5.4);
  check('past the tail the own convolver is fully unwired (the browser stops running it)',
    !player.roomWired.own && convolver.outs.length === 0 && inputsOf(ctx, convolver).length === 0 && !highpass.outs.includes(ownIn));
  player.setReverbRoute(null);
  check('back to its own room: rewired, its input fading in from silence',
    highpass.outs.includes(ownIn) && ownIn.outs[0] === convolver && convolver.outs[0] === wet && wet.outs[0] === out &&
    ownIn.gain.calls.some(c => c[0] === 'setValueAtTime' && c[1] === 0) && lastCall(ownIn)?.[0] === 'setTargetAtTime');
  check('…the shared send fades out before it is unwired', send.outs.length === 1 && lastCall(send)?.[1] === 0);
  at(5.7);
  check('…and is unwired a moment later', !player.roomWired.send && send.outs.length === 0 && !highpass.outs.includes(send));
  player.setReverbRoute(shared);
  at(6.0);
  player.setReverbRoute(null);   // a flip-flop inside the tail
  at(20);
  check('a flip-flop never unwires the room that ended up live', player.roomWired.own && convolver.outs[0] === wet && wet.outs[0] === out);
  player.setReverbRoute(shared, { immediate: true });
  check('immediate (audio birth): the idle room is unwired at once', !player.roomWired.own && convolver.outs.length === 0);
  player.setReverbWet(0.5);
  check('SPACE reaches the shared send too', lastCall(send)?.[0] === 'setTargetAtTime' && lastCall(send)[1] === 0.5);
}

console.log('\n[4] cosmos-audio: the shared room and parking, booted on the mock');
const ctx = makeCtx(), pulses = [];
globalThis.window = { AudioContext: function () { return ctx; } };
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (fn) => { pulses.push(fn); return pulses.length; };   // TransportClock's fallback timer (no Worker in Node)
const audio = await import('../audio/cosmos-audio.js');
audio.setReverbMode('shared');      // the tier is pushed before audio exists, exactly as flight-view does at entry
audio.setRowActiveStars(8);
audio.initAudio();
globalThis.setInterval = realSetInterval;
const pulse = () => { for (const fn of pulses) fn(); };
const advance = (seconds) => { for (let t = 0; t < seconds - 1e-9; t += 0.025) { ctx.currentTime += 0.025; pulse(); } };
const { muteGainNode, bedGain } = audio.debugAudioNodes();
const convolvers = () => ctx.nodes.filter(n => n.kind === 'Convolver');
const live = () => convolvers().filter(c => c.outs.length || inputsOf(ctx, c).length);
{
  const s = audio.audioDietState();
  check('a tier set before init is applied at birth: shared room, 8-star ceiling', s.reverb === 'shared' && s.rowBudget === 64, JSON.stringify(s));
  const on = live();
  check('exactly one convolver is wired, and it returns past the MIX crossfade (into muteGainNode)',
    on.length === 1 && on[0].outs.length === 1 && on[0].outs[0] === muteGainNode, `${on.length} live of ${convolvers().length}`);
  const fade = inputsOf(ctx, on[0]);
  const sends = fade.length === 1 ? inputsOf(ctx, fade[0]) : [];
  check('it is fed, through its input fade, by two sends (bed+lead, rows)', fade.length === 1 && sends.length === 2);
  audio.setMix(1);
  // One send is reverbWet (it carries SPACE, 0.3; the bed's mix level rides one stage upstream of it), the other
  // is the row send, which carries the rows' MIX level directly.
  const levels = sends.map(n => n.gain.value);
  check('the sends follow the MIX: at full rows the row send is at unity', levels.includes(1), levels.join(', '));
  audio.setMix(0);
}
audio.setReverbMode('split');
{
  check('switched to split live: both long rooms wired at once, the shared room still ringing its tail',
    live().length === 3 && audio.audioDietState().roomsWired.shared, `${live().length} live`);
  advance(2.5);
  const on = live();
  check('…and once the 2 s shared tail is over: two rooms (bed + rows), the shared one unwired',
    on.length === 2 && on.every(c => c.outs.length === 1 && c.outs[0] !== muteGainNode) && !audio.audioDietState().roomsWired.shared, `${on.length} live`);
  const bedRoom = on.find(c => c.outs[0].outs.includes(bedGain));
  check('the bed\'s room returns through bedGain again (today\'s graph)', !!bedRoom);
  audio.setReverbMode('shared');
  check('back to shared: the long rooms ring out first (no tail cut)', live().length === 3);
  advance(5.5);
  check('…then one shared room', live().length === 1 && !audio.audioDietState().roomsWired.split);
}
{
  audio.setParkMutedEngine(true);
  audio.setField([{ id: 7, pool: Array.from({ length: 12 }, (_, i) => ({ fraction: `${i}`, cents: i * 100, dev: 0, degree: i })), pan: 0, gain: 0.5, octave: 0, cutoff: 2000 }]);
  audio.setMix(0.5);
  advance(1);
  const voiced = () => audio.debugSkyState().stars.reduce((n, s) => n + s.voiced.length, 0);
  const mid = voiced();
  check(`mid-MIX on a parking tier nothing is parked and the bed sounds (${mid} voices)`, mid > 0 && !audio.audioDietState().bedParked && !audio.audioDietState().rowsParked);
  audio.setMix(0);
  check('at full bed the rows are parked (ghost notes), the bed is not', audio.audioDietState().rowsParked && !audio.audioDietState().bedParked);
  audio.setMix(1);
  advance(1);
  check('at full rows the bed lets every voice go and makes none', audio.audioDietState().bedParked && voiced() === 0 && !audio.audioDietState().rowsParked);
  audio.setMix(0.9);
  advance(1);
  check('moving the knob off the end brings the bed back', !audio.audioDietState().bedParked && voiced() > 0);
  audio.setParkMutedEngine(false);
  audio.setMix(1);
  advance(1);
  check('a tier without parking keeps the muted bed warm (today\'s behavior)', !audio.audioDietState().bedParked && voiced() > 0);
  audio.setMix(0);
  check('…and the muted rows audible-ready', !audio.audioDietState().rowsParked);
}
audio.stopAudio?.();

console.log(`\n${PASS ? '✓✓✓ AUDIO DIET PASSES' : '✗ AUDIO DIET FAILED'}`);
process.exit(PASS ? 0 : 1);
