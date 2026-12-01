// conductor.js — the Conductor's state: MIDI in → chords → the sky (HARMONY). No DOM, no audio imports; both are hooks.
//   hooks.harmony(on)   switch the engine's override        hooks.play(chord)   a new chord
// RHYTHM is the next step and will be its own toggle with its own input.
import { createChordCollector, parseMidi } from './chord-collector.js';
import { createMidiIn } from './midi-in.js';

export function createConductor({ hooks, midiRequest = null, sendingTo = () => null, now = () => performance.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = id => clearTimeout(id), collectorOptions = {} } = {}) {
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
    if (!m || !harmony) return;
    if (m.type === 'alloff') collector.releaseAll();
    else deliver(m.type === 'on' ? collector.noteOn(m.note, m.velocity, at) : collector.noteOff(m.note, at));
    arm();
  }
  const midi = createMidiIn({ request: midiRequest, onMessage: message, onChange: changed, onLost: () => { collector.releaseAll(); arm(); }, sendingTo });

  return {
    midi,
    get harmony() { return harmony; },
    get pending() { return pending; },
    get note() { return note; },
    get chord() { return collector.chord; },
    get held() { return collector.heldNotes; },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** HARMONY on / off. On asks for MIDI the first time; a refusal leaves it off with `note` saying why. */
    async setHarmony(on) {
      const mine = ++generation;
      if (!on) {
        harmony = false; pending = false; note = '';
        midi.disable(); collector.reset(); arm();
        hooks.harmony(false); changed();
        return false;
      }
      if (harmony || pending) return harmony;
      pending = true; note = ''; changed();
      const got = await midi.enable();
      if (mine !== generation) { if (!harmony) midi.disable(); return harmony; }   // switched off, or left, while the browser was asking
      pending = false;
      if (!got.ok) { note = got.reason; changed(); return false; }
      harmony = true;
      hooks.harmony(true); changed();
      return true;
    },
    chooseInput(id) { collector.releaseAll(); arm(); return midi.choose(id); },
  };
}
