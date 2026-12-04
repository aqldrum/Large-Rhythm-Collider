// assert-midi-clock.mjs — the Conductor's tapped beat as MIDI clock (../conduct/midi-clock.js) and its sender
// (CosmosMidiOut.followBeat): Start on a downbeat, Song Position + Continue mid-bar, 24 ticks a beat each once, a
// refined or re-tapped beat eased in without a Stop, the DAW's bar lines on the sky's, Stop when the groove lets go.
//   node Cosmos/tests/assert-midi-clock.mjs
import { createMidiClock, CLOCK, START, CONTINUE, STOP, SONG_POSITION, TICKS_PER_BEAT, MIDI_CLOCK_LEAD, SONG_POSITION_AHEAD } from '../conduct/midi-clock.js';
import { createAnchorGrid } from '../conduct/tempo-clock.js';
import { CosmosMidiOut } from '../audio/cosmos-midi-out.js';
import { readFileSync } from 'node:fs';

let PASS = true, count = 0;
const check = (label, ok, detail = '') => { count++; if (!ok) PASS = false; console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`); };
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;
const pos = (m) => m.bytes[1] | (m.bytes[2] << 7);
/** book in uneven windows, as a scheduler that starves now and then would */
function bookTo(clock, from, to) {
  const out = [];
  for (let t = from, i = 0; t < to; i++) { t += [0.025, 0.04, 0.11, 0.007][i % 4]; out.push(...clock.book(Math.min(t, to))); }
  return out;
}

console.log('═══ COSMOS MIDI CLOCK — assertions ═══');

console.log('\n  start');
{
  const grid = createAnchorGrid({ period: 0.5, origin: 10 }), c = createMidiClock();
  const m = c.start(grid, 11.9);   // the first beat ≥ 11.96 is 12.0: grid beat 4, a downbeat
  check('the first beat at least the lead ahead is a downbeat: Start on it, nothing else', m.length === 1 && m[0].bytes[0] === START && near(m[0].at, 12) && MIDI_CLOCK_LEAD > 0.05);
  const ticks = bookTo(c, 11.9, 14.0);
  check(`the first tick with the Start, then one every 1/24 beat (${ticks.length} to 14 s), each once across uneven windows`,
    ticks.length === 4 * TICKS_PER_BEAT + 1 && near(ticks[0].at, 12) && ticks.every((t, i) => t.bytes[0] === CLOCK && near(t.at, 12 + i * 0.5 / 24, 1e-9)));
}
{
  const grid = createAnchorGrid({ period: 0.5, origin: 10 }), c = createMidiClock();
  const m = c.start(grid, 12.95);   // first beat ≥ 13.01 is 13.5: grid beat 7, beat 4 of bar 1
  check('mid-bar: a Song Position Pointer to that beat (beat 4 = 12 sixteenths) 20 ms ahead, then Continue on it',
    m.length === 2 && m[0].bytes[0] === SONG_POSITION && pos(m[0]) === 12 && near(m[0].at, 13.5 - SONG_POSITION_AHEAD) && m[1].bytes[0] === CONTINUE && near(m[1].at, 13.5));
  const ticks = bookTo(c, 12.95, 16);
  // DAW beat = 3 + N/24; its downbeats (DAW beat a multiple of 4) must be the grid's downbeats (bar lines at 12, 14, 16 …)
  const downs = ticks.filter((t, n) => (3 * 24 + n) % 96 === 0).map((t) => t.at);
  check(`…so the DAW's bar lines are the sky's (${downs.map((x) => x.toFixed(2)).join(', ')})`, downs.length >= 1 && downs.every((x) => near(mod4(x, grid), 0, 1e-9)));
}
function mod4(t, grid) { const b = (t - grid.origin) / grid.period; return ((b % 4) + 4) % 4 < 1e-6 || ((b % 4) + 4) % 4 > 4 - 1e-6 ? 0 : (b % 4); }

console.log('\n  a new beat under a running clock');
{
  const g0 = createAnchorGrid({ period: 0.5, origin: 10 }), c = createMidiClock();
  c.start(g0, 11.9);
  const a = bookTo(c, 11.9, 13);
  const g1 = createAnchorGrid({ period: 0.499, origin: 10.003 });   // more taps: a few ms and a hair of tempo
  check('a refinement is taken (no messages, no Stop)', c.retarget(g1) === true && c.state.ease && Math.abs(c.state.ease.error) < 0.01);
  const b = bookTo(c, 13, 18);
  const all = [...a, ...b], gaps = all.slice(1).map((t, i) => t.at - all[i].at);
  check('the tick after it keeps its time: no jump at the change', near(b[0].at - a.at(-1).at, 0.5 / 24, 2e-4), `${((b[0].at - a.at(-1).at) * 1000).toFixed(3)} ms gap`);
  const from = c.state.next - b.length, settled = b.slice(TICKS_PER_BEAT * 4 + 1);
  const dawBeat0 = 0;   // started on a downbeat
  check(`after one bar of easing, every tick on the new grid (${settled.length} checked)`, settled.length > 20 && settled.every((t) => {
    const n = all.indexOf(t), want = g1.origin + (dawBeat0 + n / 24 + c.state.shift) * g1.period; return near(t.at, want, 1e-9);
  }));
  check('…and the DAW\'s bar lines on the new grid\'s downbeats', settled.filter((t) => all.indexOf(t) % 96 === 0).every((t) => mod4(t.at, g1) === 0) && settled.some((t) => all.indexOf(t) % 96 === 0));
  check('no gap during the ease strays from a tick by more than the refinement asks', gaps.every((g) => Math.abs(g - 0.5 / 24) < 2e-4), `${Math.min(...gaps)}–${Math.max(...gaps)}`);
}
{
  const g0 = createAnchorGrid({ period: 0.5, origin: 10 }), c = createMidiClock();
  c.start(g0, 11.9);
  const a = bookTo(c, 11.9, 13.1);
  const g1 = createAnchorGrid({ period: 0.4, origin: 12.85 });   // a re-tap: a new run, a new downbeat, faster
  c.retarget(g1);
  const err = c.state.ease?.error ?? 0;
  const b = bookTo(c, 13.1, 20);
  const all = [...a, ...b], gaps = b.slice(1).map((t, i) => t.at - b[i].at), tick = 0.4 / 24;
  check(`a re-downbeat: the phase left to make up is at most 2 beats (${err.toFixed(3)} s), and some (the downbeat moved)`, Math.abs(err) <= 2 * 0.4 + 1e-9 && Math.abs(err) > 0.01 && near(b[0].at - a.at(-1).at, 0.5 / 24, 1e-9));
  check(`…eased over a bar: every gap within ½–1½ ticks of the new tempo (${(Math.min(...gaps) / tick).toFixed(2)}–${(Math.max(...gaps) / tick).toFixed(2)}), never a Stop`,
    gaps.every((g) => g >= 0.5 * tick - 1e-9 && g <= 1.5 * tick + 1e-9) && all.every((t) => t.bytes[0] === CLOCK));
  const tail = b.slice(4 * TICKS_PER_BEAT + 2), downs = tail.filter((t) => all.indexOf(t) % 96 === 0);
  check(`…then the DAW's bar lines land on the new downbeats (${downs.length} checked)`, downs.length >= 2 && downs.every((t) => mod4(t.at, g1) === 0));
}

console.log('\n  stop');
{
  const g = createAnchorGrid({ period: 0.5, origin: 10 }), c = createMidiClock();
  c.start(g, 11.9); bookTo(c, 11.9, 12.5);
  const s = c.stop(12.5);
  check('Stop, now; nothing booked after; a second stop says nothing', s.length === 1 && s[0].bytes[0] === STOP && s[0].at === 12.5 && c.book(20).length === 0 && c.stop(13).length === 0 && !c.running);
  const r = c.start(g, 14.3);   // first beat ≥ 14.36 is 14.5: grid beat 9, beat 2
  check('a later groove starts again from its own beat (beat 2 = 4 sixteenths)', r.length === 2 && pos(r[0]) === 4 && near(r[1].at, 14.5) && near(c.book(14.5)[0].at, 14.5));
}

console.log('\n  the sender: CosmosMidiOut.followBeat');
{
  globalThis.performance ??= { now: () => Date.now() };
  const ctx = { currentTime: 11.9, getOutputTimestamp: () => ({ contextTime: ctx.currentTime, performanceTime: 5000 }) };
  const out = new CosmosMidiOut(ctx), sent = [];
  out.output = { name: 'IAC Bus 1', send: (bytes, ts) => sent.push({ bytes: [...bytes], ts }) };
  const g = createAnchorGrid({ period: 0.5, origin: 10 });
  out.followBeat(g, 11.9, 12.0);
  check('MIDI OUT off: nothing goes', sent.length === 0 && !out.clock.running);
  out.enabled = true;
  out.followBeat(g, 11.9, 12.0);
  check('on, a groove: Start and the first tick, on the notes\' clock (audio 12 s → 5100 ms)', sent.length === 2 && sent[0].bytes[0] === START && sent[1].bytes[0] === CLOCK && sent.every((m) => near(m.ts, 5100, 1e-6)));
  ctx.currentTime = 12.0;
  out.followBeat(g, 12.0, 12.1);
  check('the next tick books what is due, each tick once', sent.filter((m) => m.bytes[0] === CLOCK).length === 5 && out.stats.ticks === 5);
  out.followBeat(null, 12.1, 12.2);
  check('the groove let go: Stop', sent.at(-1).bytes[0] === STOP && !out.clock.running);
  out.followBeat(g, 12.2, 12.3); sent.length = 0;
  out.allNotesOff();
  check('panic and disable stop the DAW too (Stop first)', sent[0].bytes[0] === STOP && !out.clock.running);
  const src = readFileSync(new URL('../audio/cosmos-audio.js', import.meta.url), 'utf8');
  check('cosmos-audio follows the groove every scheduler tick, on the booking horizon', /guardPhase\('midiClock', \(\) => cosmosMidi\?\.followBeat\(rhythmBeat, now, now \+ SCHEDULE_AHEAD\)\)/.test(src));
}

console.log(`\n${PASS ? 'PASS' : 'FAIL'} — ${count} checks`);
process.exit(PASS ? 0 : 1);
