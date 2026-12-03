// conductor-panel.js — the CONDUCTOR face of the card: what it shows with nothing selected. Owns its DOM only; the state
// is conduct/conductor.js and the sky is behind it. HARMONY and RHYTHM are two toggles, each with its own input.
import { ALL_INPUTS } from '../conduct/midi-in.js';
import { COMPUTER_KEYS } from '../conduct/conductor.js';
import { expectedFill } from '../conduct/anchor-query.js';
import { conductLabel, noteName } from './chord-label.js';

/** the words, from the state alone: { state, line, warn, sub }. `held` and `keysBase` matter only on the computer keys. */
export function conductorText({ harmony, pending, note, chord, inputs = [], heard = [], choice = ALL_INPUTS, held = [], keysBase = 60 }) {
  if (pending) return { state: 'ASKING', line: 'Waiting for MIDI permission…', warn: false, sub: 'waiting for MIDI' };
  if (!harmony) return { state: 'OFF', line: note || 'Play chords on a MIDI keyboard or the computer keys and the sky tunes to them.', warn: !!note, sub: 'harmony off' };
  if (choice === COMPUTER_KEYS) {
    const octave = `Z X octave (A is ${noteName(keysBase)})`;
    if (chord) return { state: 'ON', line: `${chord.notes.map(noteName).join('  ')} · ${octave}`, warn: false, sub: conductLabel(chord.pcs, chord.bassPc).text };
    const lead = note ? `${note} ` : '';
    const line = held.length ? `${held.map(noteName).join('  ')} · hold three different notes at once`
      : `${lead}Hold three keys at once: A S D F G H J K are white, W E T Y U O P black. ${octave}.`;
    return { state: 'ON', line, warn: !!note && !held.length, sub: 'computer keys' };
  }
  if (choice !== ALL_INPUTS && inputs.find(i => i.id === choice)?.blocked)
    return { state: 'ON', line: 'Cosmos is sending MIDI to that port, so it isn’t heard here.', warn: true, sub: 'no input' };
  if (!heard.length) return { state: 'ON', line: inputs.some(i => i.bus) ? 'No keyboard found. To use a virtual bus, choose it below.' : 'No MIDI keyboard found. Plug one in.', warn: true, sub: 'no input' };
  if (!chord) return { state: 'ON', line: 'Play a chord of three or more notes.', warn: false, sub: 'listening' };
  return { state: 'ON', line: chord.notes.map(noteName).join('  '), warn: false, sub: conductLabel(chord.pcs, chord.bassPc).text };
}

/** RHYTHM's words: { state, line, warn, sub }. `sky` is the engine's currentRhythm(). */
export function rhythmText({ rhythm, note, beat, taps = 0, sky = {} }) {
  if (!rhythm) return { state: 'OFF', line: 'Tap a beat and the sky’s notes are picked by it.', warn: false, sub: '' };
  if (!beat) {
    const left = Math.max(1, 4 - taps);
    const line = taps >= 4 ? 'Those taps are uneven. Keep tapping a steady beat.' : taps ? `${left} more` : 'Tap four beats, starting on the 1: a pad, the B key, or TAP.';
    return { state: 'ON', line: note && !taps ? `${note} Tap with the B key or TAP.` : line, warn: !!note && !taps, sub: 'tap a beat' };
  }
  const bpm = 60 / beat.period, fill = expectedFill(sky.notesPerSec || 0, sky.delta || 0);
  return { state: 'ON', line: `${bpm.toFixed(1)} BPM · about ${Math.round(fill * 100)}% of 16ths filled${fill < 0.35 ? '. Turn SPEED up for more.' : ''}`, warn: false, sub: `${Math.round(bpm)} bpm` };
}

export function createConductorPanel({ host, conductor, onSub = () => {}, rhythmState = () => ({}), onGrip = () => {} }) {
  const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
  const makeToggle = name => { const button = el('button', 'conduct-toggle'), state = el('b', 'conduct-state'); button.type = 'button'; button.append(el('span', '', name), state); return [button, state]; };
  const [toggle, toggleState] = makeToggle('Harmony'), [rhythmToggle, rhythmToggleState] = makeToggle('Rhythm');
  rhythmToggle.classList.add('conduct-second');
  const chordEl = el('div', 'conduct-chord'); chordEl.setAttribute('aria-live', 'polite');
  const makeInput = name => { const row = el('label', 'conduct-input'), list = el('select'); list.setAttribute('aria-label', `Input for ${name}`); row.append(el('span', '', 'Input'), list); return [row, list]; };
  const line = el('p', 'conduct-line'), [inputRow, select] = makeInput('harmony');
  const rhythmLine = el('p', 'conduct-line'), [rhythmInputRow, rhythmSelect] = makeInput('rhythm');
  const rhythmControls = el('div', 'conduct-rhythm'), pad = el('button', 'conduct-tap', 'Tap'), gripRow = el('label', 'conduct-input'), grip = el('input');
  pad.type = 'button'; pad.setAttribute('aria-label', 'Tap the beat');
  grip.type = 'range'; grip.min = '0'; grip.max = '1'; grip.step = '0.01'; grip.value = '1'; grip.setAttribute('aria-label', 'Grip: how much of the sky follows the beat');
  gripRow.append(el('span', '', 'Grip'), grip);
  const [drumsToggle, drumsToggleState] = makeToggle('Drums');
  drumsToggle.classList.add('conduct-drums');
  drumsToggle.title = 'The ratios just outside the chord’s tones strike as muted drums, on your beat';
  rhythmControls.append(pad, gripRow, drumsToggle, rhythmInputRow);
  const hint = el('p', 'conduct-hint', 'Select a star, web, or bloom node to inspect.');
  host.replaceChildren(toggle, chordEl, line, inputRow, rhythmToggle, rhythmLine, rhythmControls, hint);

  const optionsKeys = new Map();
  function refreshInputs(list, midi, { choice = midi.choice, extra = [] } = {}) {
    const inputs = midi.inputs(), key = JSON.stringify([inputs, choice]);
    if (key === optionsKeys.get(list)) return;   // rebuilt only when the ports change: a rebuild would close an open list
    optionsKeys.set(list, key);
    list.replaceChildren(...[{ id: ALL_INPUTS, name: 'All MIDI keyboards' }, ...inputs, ...extra].map(i => {
      const option = el('option', '', i.name + (i.bus ? ' (bus)' : '')); option.value = i.id; option.selected = i.id === choice; return option;
    }));
  }
  const KEYS_OPTION = [{ id: COMPUTER_KEYS, name: 'Computer keys' }];
  /** RHYTHM's line alone: the fill it reports moves with SPEED and the sky, which the Conductor does not hear about */
  function refreshRhythmLine() {
    const { rhythm, rhythmNote, beat, taps } = conductor, text = rhythmText({ rhythm, note: rhythmNote, beat, taps, sky: rhythmState() });
    if (rhythmLine.textContent !== text.line) rhythmLine.textContent = text.line;
    rhythmLine.classList.toggle('warn', text.warn);
    return text;
  }
  function refresh() {
    const { harmony, pending, note, chord, midi, input, held, keysBase } = conductor, inputs = midi.inputs();
    const text = conductorText({ harmony, pending, note, chord, inputs, heard: midi.heard(), choice: input, held, keysBase });
    toggle.setAttribute('aria-pressed', String(harmony)); toggle.classList.toggle('on', harmony); toggle.disabled = pending;
    toggleState.textContent = text.state;
    line.textContent = text.line; line.classList.toggle('warn', text.warn);
    const name = harmony && chord ? conductLabel(chord.pcs, chord.bassPc).text : '';
    chordEl.textContent = name; chordEl.hidden = !name;
    inputRow.hidden = !harmony;   // the computer keys are always there to choose
    refreshInputs(select, midi, { choice: input, extra: KEYS_OPTION });
    const { rhythm, rhythmMidi } = conductor, said = refreshRhythmLine();
    rhythmToggle.setAttribute('aria-pressed', String(rhythm)); rhythmToggle.classList.toggle('on', rhythm);
    rhythmToggleState.textContent = said.state;
    rhythmControls.hidden = !rhythm; rhythmInputRow.hidden = !rhythmMidi.inputs().length;
    const drums = conductor.drums;
    drumsToggle.setAttribute('aria-pressed', String(drums)); drumsToggle.classList.toggle('on', drums);
    drumsToggleState.textContent = drums ? (conductor.beat ? 'ON' : 'WAITS FOR BEAT') : 'OFF';
    refreshInputs(rhythmSelect, rhythmMidi);
    onSub(!rhythm ? text.sub : harmony || pending ? `${text.sub} · ${said.sub}` : said.sub);
  }
  toggle.addEventListener('mousedown', e => e.preventDefault());   // a focused button would take SPACE (boost)
  toggle.addEventListener('click', () => { conductor.setHarmony(!conductor.harmony); });
  select.addEventListener('change', () => { conductor.chooseInput(select.value); select.blur(); refresh(); });   // hand the keys back to the flight
  rhythmToggle.addEventListener('mousedown', e => e.preventDefault());
  /** RHYTHM on at full grip, as the toggle does it — the B key calls this too, so a first tap needs no trip to the card */
  function startRhythm() {
    if (conductor.rhythm) return;
    grip.value = '1'; onGrip(1);
    conductor.setRhythm(true);
  }
  rhythmToggle.addEventListener('click', () => { if (conductor.rhythm) conductor.setRhythm(false); else startRhythm(); });
  drumsToggle.addEventListener('mousedown', e => e.preventDefault());
  drumsToggle.addEventListener('click', () => conductor.setDrums(!conductor.drums));
  pad.addEventListener('pointerdown', e => { e.preventDefault(); conductor.tap(e.timeStamp || performance.now()); });
  grip.addEventListener('input', () => onGrip(+grip.value));
  grip.addEventListener('change', () => grip.blur());
  rhythmSelect.addEventListener('change', () => { conductor.chooseRhythmInput(rhythmSelect.value); rhythmSelect.blur(); refresh(); });
  conductor.subscribe(refresh);
  refresh();
  return { refresh, refreshRhythmLine, startRhythm };
}
