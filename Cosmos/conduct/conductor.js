// conductor.js — the Conductor's state: MIDI in → chords → the sky (HARMONY), and taps → a beat → the sky (RHYTHM), each
// with its own toggle and its own input. No DOM, no audio imports; both are hooks.
//   hooks.harmony(on)   switch the engine's override        hooks.play(chord)   a new chord
//   hooks.rhythm(on)    RHYTHM switched                     hooks.beat({ period, origin })   a beat, or a better one
//   hooks.audioTime(ms) a performance.now() time on the audio clock, or null while there is none
//   hooks.drums(on)     DRUMS switched (only with RHYTHM on; RHYTHM off takes it off too)
// RHYTHM listens by MIDI and by tap(), so without MIDI it still works. First tap = downbeat (RULED, Avery, 2026-12-01).
// HARMONY listens to MIDI or to the computer keys (COMPUTER_KEYS, computer-keys.js), one at a time; with no MIDI to be
// had (refused, or a browser without it) it comes on with the computer keys rather than staying off.
import { createChordCollector, parseMidi } from './chord-collector.js';
import { createComputerKeys, KEY_VELOCITY } from './computer-keys.js';
import { createMidiIn } from './midi-in.js';
import { createTapTempo } from './tempo-clock.js';

// Taps this uneven (RMS, seconds and share of a beat) are not a tempo yet: they keep arriving, the beat waits.
const TAP_SPREAD_SECONDS = 0.02, TAP_SPREAD_SHARE = 0.05;
/** HARMONY's input choice for the computer keyboard (beside ALL_INPUTS and the port ids) */
export const COMPUTER_KEYS = 'computer-keys';

export function createConductor({ hooks, midiRequest = null, sendingTo = () => null, now = () => performance.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = id => clearTimeout(id), collectorOptions = {}, rhythmMidiRequest = midiRequest } = {}) {
  const collector = createChordCollector(collectorOptions), listeners = new Set();
  let harmony = false, pending = false, note = '', timer = null, generation = 0;
  const changed = () => { for (const fn of listeners) fn(); };

  function deliver(chord) { if (chord && harmony) { hooks.play(chord); changed(); } }
  function arm() {
    if (timer !== null) { clearTimer(timer); timer = null; }
    const due = collector.nextDue();
    if (due === Infinity) return;
    timer = setTimer(() => { timer = null; deliver(collector.poll(Math.max(now(), due))); arm(); }, Math.max(0, due - now()));
  }
  function message(data, at) {
    const m = parseMidi(data);
    if (!m || !harmony || typing) return;
    if (m.type === 'alloff') collector.releaseAll();
    else deliver(m.type === 'on' ? collector.noteOn(m.note, m.velocity, at) : collector.noteOff(m.note, at));
    arm();
  }
  let typing = false;   // HARMONY's input is the computer keys
  const computerKeys = createComputerKeys({
    on: (n, at) => { deliver(collector.noteOn(n, KEY_VELOCITY, at)); arm(); changed(); },
    off: (n, at) => { deliver(collector.noteOff(n, at)); arm(); changed(); },
  });
  function letGo() { computerKeys.releaseAll(); collector.releaseAll(); arm(); }
  const midi = createMidiIn({ request: midiRequest, onMessage: message, onChange: changed, onLost: () => { collector.releaseAll(); arm(); }, sendingTo });

  const tempo = createTapTempo();
  let rhythm = false, rhythmNote = '', beat = null, rhythmGeneration = 0, drums = false;
  function setDrums(on) {
    const next = !!on && rhythm;
    if (next === drums) return drums;
    drums = next; hooks.drums?.(drums); changed();
    return drums;
  }
  function tap(atMs) {
    if (!rhythm) return false;
    const fit = tempo.tap(hooks.audioTime(atMs) ?? NaN);
    if (fit && fit.spread <= Math.max(TAP_SPREAD_SECONDS, TAP_SPREAD_SHARE * fit.period)) {
      beat = { period: fit.period, origin: fit.origin };
      hooks.beat(beat);
    }
    changed();
    return true;
  }
  // With both toggles on one keyboard, its chords must not go on re-tapping a tempo it has already set: the pad can.
  const sharedWithHarmony = p => harmony && !!beat && midi.heard().includes(p?.name || 'MIDI input');
  const rhythmMidi = createMidiIn({ request: rhythmMidiRequest, onChange: changed, sendingTo,
    onMessage: (data, at, p) => { if (parseMidi(data)?.type === 'on' && !sharedWithHarmony(p)) tap(at); } });

  return {
    midi, rhythmMidi,
    get rhythm() { return rhythm; },
    get rhythmNote() { return rhythmNote; },
    /** DRUMS: the ratios just outside the chord's tone windows strike as muted nodes (sounding once a beat is set) */
    get drums() { return drums; },
    setDrums,
    /** the beat in force ({ period, origin } on the audio clock), or null before four even taps */
    get beat() { return beat; },
    get taps() { return tempo.count; },
    tap,
    /** RHYTHM on / off. On, nothing changes until a beat is tapped. No MIDI only means tapping by hand. */
    async setRhythm(on) {
      const mine = ++rhythmGeneration;
      if (!on) {
        const was = rhythm;
        if (drums) { drums = false; hooks.drums?.(false); }
        rhythm = false; rhythmNote = ''; beat = null; tempo.reset(); rhythmMidi.disable();
        if (was) hooks.rhythm(false);
        changed();
        return false;
      }
      // DRUMS default ON with RHYTHM (Avery, 2026-12-02); they only sound once a beat is set, and can be switched off after.
      if (!rhythm) { rhythm = true; rhythmNote = ''; hooks.rhythm(true); setDrums(true); changed(); }
      const got = await rhythmMidi.enable();
      if (mine !== rhythmGeneration) { if (!rhythm) rhythmMidi.disable(); return rhythm; }
      rhythmNote = got.ok ? '' : got.reason; changed();
      return rhythm;
    },
    chooseRhythmInput: id => rhythmMidi.choose(id),
    get harmony() { return harmony; },
    get pending() { return pending; },
    get note() { return note; },
    get chord() { return collector.chord; },
    get held() { return collector.heldNotes; },
    /** HARMONY is on and listening to the computer keys: flight-view hands them key() before it flies */
    get typing() { return harmony && typing; },
    /** the input chosen: COMPUTER_KEYS, ALL_INPUTS or a port id */
    get input() { return typing ? COMPUTER_KEYS : midi.choice; },
    /** the computer keys' lowest C (MIDI note) */
    get keysBase() { return computerKeys.base; },
    /** a computer key down or up (KeyboardEvent.code) → true when it is a musical key and so not the flight's */
    key(code, down, atMs, repeat = false) {
      if (!down) return computerKeys.up(code, atMs);
      if (!harmony || !typing) return false;
      const base = computerKeys.base, mine = computerKeys.down(code, atMs, repeat);
      if (computerKeys.base !== base) changed();
      return mine;
    },
    /** the window lost focus: no keyup will come for keys held now */
    releaseKeys() { if (computerKeys.held.length) { letGo(); changed(); } },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** HARMONY on / off. On asks for MIDI the first time; a refusal leaves it off with `note` saying why. */
    async setHarmony(on) {
      const mine = ++generation;
      if (!on) {
        harmony = false; pending = false; note = '';
        midi.disable(); computerKeys.releaseAll(); collector.reset(); arm();
        hooks.harmony(false); changed();
        return false;
      }
      if (harmony || pending) return harmony;
      pending = true; note = ''; changed();
      const got = await midi.enable();
      if (mine !== generation) { if (!harmony) midi.disable(); return harmony; }   // switched off, or left, while the browser was asking
      pending = false;
      note = got.ok ? '' : got.reason;
      if (!got.ok) typing = true;   // no MIDI: the computer keys are what is left
      harmony = true;
      hooks.harmony(true); changed();
      return true;
    },
    chooseInput(id) {
      letGo();
      if (id === COMPUTER_KEYS) { typing = true; changed(); return COMPUTER_KEYS; }
      typing = false; note = '';
      return midi.choose(id);
    },
  };
}
