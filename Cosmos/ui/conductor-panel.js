// conductor-panel.js — the CONDUCTOR face of the card: what it shows with nothing selected. Owns its DOM only; the state
// is conduct/conductor.js and the sky is behind it. HARMONY only so far: RHYTHM will be a second toggle with its own input.
import { ALL_INPUTS } from '../conduct/midi-in.js';
import { conductLabel, noteName } from './chord-label.js';

/** the words, from the state alone: { state, line, warn, sub } */
export function conductorText({ harmony, pending, note, chord, inputs = [], heard = [], choice = ALL_INPUTS }) {
  if (pending) return { state: 'ASKING', line: 'Waiting for MIDI permission…', warn: false, sub: 'waiting for MIDI' };
  if (!harmony) return { state: 'OFF', line: note || 'Play chords on a MIDI keyboard and the sky tunes to them.', warn: !!note, sub: 'harmony off' };
  if (choice !== ALL_INPUTS && inputs.find(i => i.id === choice)?.blocked)
    return { state: 'ON', line: 'Cosmos is sending MIDI to that port, so it isn’t heard here.', warn: true, sub: 'no input' };
  if (!heard.length) return { state: 'ON', line: inputs.some(i => i.bus) ? 'No keyboard found. To use a virtual bus, choose it below.' : 'No MIDI keyboard found. Plug one in.', warn: true, sub: 'no input' };
  if (!chord) return { state: 'ON', line: 'Play a chord of three or more notes.', warn: false, sub: 'listening' };
  return { state: 'ON', line: chord.notes.map(noteName).join('  '), warn: false, sub: conductLabel(chord.pcs, chord.bassPc).text };
}

export function createConductorPanel({ host, conductor, onSub = () => {} }) {
  const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
  const toggle = el('button', 'conduct-toggle'); toggle.type = 'button';
  const toggleState = el('b', 'conduct-state');
  toggle.append(el('span', '', 'Harmony'), toggleState);
  const chordEl = el('div', 'conduct-chord'); chordEl.setAttribute('aria-live', 'polite');
  const line = el('p', 'conduct-line'), inputRow = el('label', 'conduct-input'), select = el('select');
  select.setAttribute('aria-label', 'MIDI input for harmony');
  inputRow.append(el('span', '', 'Input'), select);
  const hint = el('p', 'conduct-hint', 'Select a star, web, or bloom node to inspect.');
  host.replaceChildren(toggle, chordEl, line, inputRow, hint);

  let optionsKey = null;
  function refresh() {
    const { harmony, pending, note, chord, midi } = conductor, inputs = midi.inputs();
    const text = conductorText({ harmony, pending, note, chord, inputs, heard: midi.heard(), choice: midi.choice });
    toggle.setAttribute('aria-pressed', String(harmony)); toggle.classList.toggle('on', harmony); toggle.disabled = pending;
    toggleState.textContent = text.state;
    line.textContent = text.line; line.classList.toggle('warn', text.warn);
    const name = harmony && chord ? conductLabel(chord.pcs, chord.bassPc).text : '';
    chordEl.textContent = name; chordEl.hidden = !name;
    inputRow.hidden = !harmony || !inputs.length;
    const key = JSON.stringify([inputs, midi.choice]);
    if (key !== optionsKey) {   // rebuilt only when the ports change: a rebuild would close an open list
      optionsKey = key;
      select.replaceChildren(...[{ id: ALL_INPUTS, name: 'All keyboards' }, ...inputs].map(i => {
        const option = el('option', '', i.name + (i.bus ? ' (bus)' : '')); option.value = i.id; option.selected = i.id === midi.choice; return option;
      }));
    }
    onSub(text.sub);
  }
  toggle.addEventListener('mousedown', e => e.preventDefault());   // a focused button would take SPACE (boost)
  toggle.addEventListener('click', () => { conductor.setHarmony(!conductor.harmony); });
  select.addEventListener('change', () => { conductor.chooseInput(select.value); select.blur(); refresh(); });   // hand the keys back to the flight
  conductor.subscribe(refresh);
  refresh();
  return { refresh };
}
