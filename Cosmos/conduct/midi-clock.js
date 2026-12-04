// midi-clock.js — the tapped beat as MIDI clock, for a DAW to follow and record to its grid (Avery, 2026-12-03: the site
// generates, the DAW gets the grid from it; MIDI only). PURE: times are seconds on the audio clock, given by the caller;
// it returns the messages and when they go, and the sender (cosmos-midi-out.js) turns those times into Web MIDI
// timestamps the same way it times its notes, so the ticks and the notes agree.
//
//   beat      tempo-clock's anchor grid: `period` (a beat, the DAW's quarter note), `origin` (a downbeat), 4 beats a
//             bar. The beat lives in wall time, so the universal tick's rate never moves the clock.
//   start     on the first beat at least `lead` ahead: the DAW's bar 1 is the sky's bar that beat sits in. On a
//             downbeat, Start; on beat 2, 3 or 4, a Song Position Pointer (that beat, in sixteenths) 20 ms before,
//             then Continue, so the DAW lands mid-bar 1 and its bar lines are the sky's. The first tick goes with it.
//   ticks     24 a beat: tick N sits on the grid at the DAW's beat startBeat + N/24, a whole number of bars (`shift`)
//             from the grid's own count. book(until) hands out every tick up to `until`, each once.
//   a new beat  (more taps refine it, or a re-tap starts a new run with a new downbeat) moves the grid under a clock
//             that is already running. Never a Stop (that would end the DAW's take): the next tick keeps its time, the
//             bar count is re-matched to the nearest whole bar of the new grid (so the phase left to make up is at
//             most 2 beats), and that error is eased out linearly over the next bar (96 ticks). A refinement's error
//             is a few ms and nobody hears the ease; a re-downbeat's is a bar where the DAW's tempo bends to catch up.
//             Spacing never falls below half a tick or grows past 1.5, since the error is at most 2 of the 4 beats.
//   stop      Stop, now (the ticks already queued arrive after it; a stopped DAW ignores them).

export const CLOCK = 0xF8, START = 0xFA, CONTINUE = 0xFB, STOP = 0xFC, SONG_POSITION = 0xF2;
export const TICKS_PER_BEAT = 24;
export const MIDI_CLOCK_LEAD = 0.06;        // seconds: the earliest a start can roll after it is asked for
export const SONG_POSITION_AHEAD = 0.02;    // seconds the pointer goes before its Continue, the DAW stopped
const EASE_TICKS = 4 * TICKS_PER_BEAT;      // a new beat's phase error eased out over one bar

const mod = (a, m) => ((a % m) + m) % m;

/**
 * createMidiClock() → { running, start(beat, now, lead?) → messages, retarget(beat), book(until) → messages,
 *   stop(now) → messages, state }. A message is { bytes, at } (at: audio seconds).
 */
export function createMidiClock() {
  let running = false, beat = null, startBeat = 0, shift = 0, next = 0, ease = null;   // ease: { error, from }
  const beatsPerBar = () => beat.beatsPerBar ?? 4;
  /** tick N's time on the current grid, with what is left of an easing */
  function timeOf(n) {
    const t = beat.origin + (startBeat + n / TICKS_PER_BEAT + shift) * beat.period;
    if (!ease) return t;
    const left = 1 - (n - ease.from) / EASE_TICKS;
    return left > 0 ? t + ease.error * Math.min(1, left) : t;
  }
  return {
    get running() { return running; },
    get state() { return { running, startBeat, shift, next, ease: ease ? { ...ease } : null, period: beat?.period ?? 0 }; },
    start(grid, now, lead = MIDI_CLOCK_LEAD) {
      if (!grid || !(grid.period > 0) || !Number.isFinite(grid.origin) || !Number.isFinite(now)) return [];
      beat = grid; ease = null; next = 0; running = true;
      const B = beatsPerBar();
      const roll = Math.ceil((now + lead - beat.origin) / beat.period - 1e-9);   // the grid's beat it rolls on
      startBeat = mod(roll, B); shift = roll - startBeat;                          // a whole number of bars
      const at = beat.origin + roll * beat.period;
      if (startBeat === 0) return [{ bytes: [START], at }];
      const n = startBeat * 4;                                                     // sixteenths into bar 1
      return [{ bytes: [SONG_POSITION, n & 0x7F, (n >> 7) & 0x7F], at: Math.max(now, at - SONG_POSITION_AHEAD) }, { bytes: [CONTINUE], at }];
    },
    retarget(grid) {
      if (!running || !grid || grid === beat || !(grid.period > 0) || !Number.isFinite(grid.origin)) return false;
      const keep = timeOf(next), B = beatsPerBar(), dawBeat = startBeat + next / TICKS_PER_BEAT;
      beat = grid;
      shift = B * Math.round(((keep - beat.origin) / beat.period - dawBeat) / B);
      const error = keep - (beat.origin + (dawBeat + shift) * beat.period);
      ease = Math.abs(error) > 1e-9 ? { error, from: next } : null;
      return true;
    },
    book(until) {
      if (!running) return [];
      const out = [];
      for (let t = timeOf(next); t <= until && out.length < 4096; t = timeOf(next)) { out.push({ bytes: [CLOCK], at: t }); next++; }
      if (ease && next - ease.from >= EASE_TICKS) ease = null;
      return out;
    },
    stop(now) {
      if (!running) return [];
      running = false; beat = null; ease = null;
      return [{ bytes: [STOP], at: now }];
    },
  };
}
