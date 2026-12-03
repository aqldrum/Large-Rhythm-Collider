// computer-keys.js — the computer keyboard as a HARMONY input (2026-12-03). PURE: key codes in, MIDI note numbers out.
// The DAW layout (Ableton's musical typing): the home row is the white keys, the row above it the black ones, and Z / X
// shift the octave. Codes are PHYSICAL keys (KeyboardEvent.code), so the shape is the same on AZERTY or Dvorak.
//
//    W E   T Y U   O P            C♯ D♯   F♯ G♯ A♯   C♯ D♯
//   A S D F G H J K L ; '        C  D  E  F  G  A  B  C  D  E  F
//
// Every key sounding remembers the note it struck, so an octave change while keys are held lets go of the right notes.
// The keys overlap the flight's (W A S D E move, G gravity, H hold, T travel), so flight-view hands them here only while
// this is HARMONY's input; arrows, SPACE, Q, B and the rest still fly.

export const KEY_OFFSETS = Object.freeze({
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11,
  KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16, Quote: 17,
});
export const OCTAVE_DOWN = 'KeyZ', OCTAVE_UP = 'KeyX';
const BASE_MIN = 12, BASE_MAX = 108;   // the lowest key's C stays inside C0…C8, so every key is a MIDI note
export const DEFAULT_BASE = 60;        // A = middle C (C4, 261.6 Hz)
export const KEY_VELOCITY = 0.8;       // the keys can't feel how hard they are struck

/** is this a key the layout owns (a note or an octave key)? */
export const ownsKey = code => code in KEY_OFFSETS || code === OCTAVE_DOWN || code === OCTAVE_UP;

/**
 * hooks.on(note, tMs) / hooks.off(note, tMs). down() and up() return true when the key is the layout's, so the caller
 * keeps it from the flight; a held key's auto-repeat is swallowed.
 */
export function createComputerKeys({ on = () => {}, off = () => {}, base = DEFAULT_BASE } = {}) {
  const sounding = new Map();   // code → note
  let low = base;
  return {
    get base() { return low; },
    get held() { return [...sounding.values()].sort((a, b) => a - b); },
    down(code, tMs, repeat = false) {
      if (!ownsKey(code)) return false;
      if (repeat || sounding.has(code)) return true;
      if (code === OCTAVE_DOWN || code === OCTAVE_UP) {
        low = Math.max(BASE_MIN, Math.min(BASE_MAX, low + (code === OCTAVE_UP ? 12 : -12)));
        return true;
      }
      const note = low + KEY_OFFSETS[code];
      if (note > 127) return true;
      sounding.set(code, note);
      on(note, tMs);
      return true;
    },
    up(code, tMs) {
      if (!sounding.has(code)) return ownsKey(code);
      const note = sounding.get(code);
      sounding.delete(code);
      // across an octave change two keys can hold one note (K, then X, then A): it is let go with the last of them
      if (![...sounding.values()].includes(note)) off(note, tMs);
      return true;
    },
    /** the window lost focus, or the input changed: a keyup will never come, so nothing is held */
    releaseAll() { sounding.clear(); },
  };
}
