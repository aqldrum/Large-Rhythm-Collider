// scale-notepad.js — the SCALE pencil's notepad: type ratios or cents, one per line, and save them as a custom scale.
// 1/1 is printed above the pad and always in the scale; the octave is implied. Each line gets a readout in the gutter
// (its pitch class in cents, or what went wrong). Saving stores the scale (custom-scales.js) and selects it.
// It owns its DOM only; the rail passes in what it needs:
//   store                      custom-scales createCustomScaleStore()
//   currentScale()             the selected scale id
//   selectScale(id)            select a scale on the rail
//   scaleEdited(id)            a saved scale's notes changed under the id the rail already holds
import { parseScaleText, formatCents, defaultCustomName, customScalePolicy } from '../audio/custom-scales.js';
import { CUSTOM_SCALE_ID, DEFAULT_SCALE_POLICY } from '../audio/harmony-policy.js';

const DELETE_CONFIRM_MS = 3000;
export const PENCIL_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';

// Gutter text for one line of parseScaleText's feedback.
export function lineReadout(line) {
  if (line.errors.length) return { text: '✗', title: line.errors.join('; '), error: true };
  if (!line.notes.length) return { text: '', title: '' };
  const one = note => note.octave ? '= 1/1' : note.duplicate ? 'repeat' : formatCents(note.cents);
  const hints = line.notes.map(note => note.octave ? 'the octave is always in the scale' : note.duplicate ? 'already in the scale' : '')
    .filter(Boolean);
  const folded = line.notes.filter(n => n.ratio && !n.octave && !n.duplicate).map(n => n.ratio);
  return {
    text: line.notes.length === 1 ? one(line.notes[0]) : `${line.notes.length} notes`,
    title: [...line.notes.map(one), ...(folded.length ? [`as ${folded.join(' ')}`] : []), ...hints].join(' · '),
    dim: line.notes.every(n => n.octave || n.duplicate),
  };
}

// The line under the pad: how many notes, how wide each note's window is, or the first thing to fix.
export function notepadSummary(parsed, id) {
  if (parsed.errors.length) {
    const { line, message } = parsed.errors[0];
    return { text: `Line ${line}: ${message}${parsed.errors.length > 1 ? ` (+${parsed.errors.length - 1} more)` : ''}`, error: true };
  }
  const policy = customScalePolicy({ id, name: '', text: parsed.lines.map(l => l.text).join('\n') });
  const n = parsed.pitches.length;
  return { text: `${n} note${n === 1 ? '' : 's'} per octave · catches within ±${policy.toleranceCents.toFixed(policy.toleranceCents < 10 ? 1 : 0)}¢`, error: false };
}

export function createScaleNotepad({ store, currentScale, selectScale, scaleEdited }) {
  const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
  const button = (className, text, onClick) => {
    const node = el('button', className, text); node.type = 'button';
    node.addEventListener('mousedown', e => e.preventDefault());   // keep the caret in the pad, and SPACE on the flight
    node.addEventListener('click', onClick);
    return node;
  };

  const pencil = el('button', 'rail-scale-pencil'); pencil.type = 'button';
  pencil.innerHTML = PENCIL_ICON;
  pencil.setAttribute('aria-label', 'Write a custom scale'); pencil.title = 'Write a custom scale';
  pencil.setAttribute('aria-expanded', 'false');
  pencil.addEventListener('mousedown', e => e.preventDefault());
  pencil.addEventListener('click', () => (isOpen ? close() : open()));

  const panel = el('div', 'scale-notepad'); panel.hidden = true;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Custom scale');
  const name = el('input', 'scale-notepad-name'); name.type = 'text'; name.autocomplete = 'off'; name.spellcheck = false;
  name.setAttribute('aria-label', 'Scale name'); name.maxLength = 40;
  const closeBtn = button('scale-notepad-close', '×', () => close()); closeBtn.setAttribute('aria-label', 'Close');
  const head = el('div', 'scale-notepad-head'); head.append(name, closeBtn);

  const root = el('div', 'scale-notepad-root'); root.append(el('span', '', '1/1'), el('span', '', '0.0¢'));
  root.title = '1/1 is always in the scale, and every octave of each note';
  const pad = el('textarea', 'scale-notepad-pad'); pad.wrap = 'off'; pad.spellcheck = false; pad.rows = 8;
  pad.setAttribute('aria-label', 'Notes, one per line: ratios (5/4) or cents (386.3)');
  pad.placeholder = '9/8\n5/4\n701.96\n7/4';
  const gutter = el('div', 'scale-notepad-gutter'); gutter.setAttribute('aria-hidden', 'true');
  const sheet = el('div', 'scale-notepad-sheet'); sheet.append(pad, gutter);
  const summary = el('div', 'scale-notepad-summary'); summary.setAttribute('aria-live', 'polite');

  const newBtn = button('scale-notepad-btn', 'NEW', () => { if (dirty() && !confirmDiscard()) return; load(null); pad.focus(); });
  const deleteBtn = button('scale-notepad-btn', 'DELETE', () => removeCurrent());
  const saveBtn = button('scale-notepad-btn scale-notepad-save', 'SAVE', () => save());
  const actions = el('div', 'scale-notepad-actions'); actions.append(newBtn, deleteBtn, el('span', 'scale-notepad-spacer'), saveBtn);
  panel.append(head, root, sheet, summary, actions);

  // What the pad is editing: a saved scale's id, or a fresh id that is not stored until SAVE.
  let isOpen = false, editing = null, baseline = { name: '', text: '' }, deleteArmed = 0, parsed = parseScaleText('');
  const saved = () => !!store.get(editing);
  const dirty = () => name.value.trim() !== baseline.name || pad.value !== baseline.text;
  // An unsaved pad is only ever thrown away by NEW; closing keeps it for next time.
  const confirmDiscard = () => typeof window === 'undefined' || window.confirm('Discard the unsaved notes on the pad?');

  function load(id) {
    const record = id ? store.get(id) : null;
    editing = record ? record.id : store.nextId();
    baseline = { name: record?.name || '', text: record?.text || '' };
    name.value = baseline.name; pad.value = baseline.text;
    name.placeholder = defaultCustomName(editing);
    disarmDelete();
    render();
  }

  function render() {
    parsed = parseScaleText(pad.value);
    gutter.replaceChildren(...parsed.lines.map(line => {
      const r = lineReadout(line), row = el('div', 'scale-notepad-readout', r.text || ' ');
      if (r.title) row.title = r.title;
      row.classList.toggle('error', !!r.error); row.classList.toggle('dim', !!r.dim);
      return row;
    }));
    gutter.scrollTop = pad.scrollTop;
    const s = notepadSummary(parsed, editing);
    summary.textContent = s.text; summary.classList.toggle('error', s.error);
    saveBtn.disabled = parsed.errors.length > 0 || (saved() && !dirty());
    deleteBtn.disabled = !saved();
    saveBtn.textContent = saved() && !dirty() ? 'SAVED' : 'SAVE';
  }

  function save() {
    if (parsed.errors.length) return;
    const wasSaved = saved(), notesChanged = pad.value !== baseline.text;
    const record = store.save({ id: editing, name: name.value, text: pad.value });
    editing = record.id; baseline = { name: record.name, text: record.text };
    // A rename needs nothing from the engine (the readout re-reads the label); new notes re-start the decision.
    if (wasSaved && currentScale() === record.id) { if (notesChanged) scaleEdited(record.id); }
    else selectScale(record.id);
    render();
  }

  function disarmDelete() { clearTimeout(deleteArmed); deleteArmed = 0; deleteBtn.textContent = 'DELETE'; deleteBtn.classList.remove('armed'); }
  function removeCurrent() {
    if (!saved()) return;
    if (!deleteArmed) {   // two presses: this one arms, the next within 3 s deletes
      deleteBtn.textContent = 'SURE?'; deleteBtn.classList.add('armed');
      deleteArmed = setTimeout(disarmDelete, DELETE_CONFIRM_MS);
      return;
    }
    const id = editing;
    disarmDelete();
    store.remove(id);
    if (currentScale() === id) selectScale(DEFAULT_SCALE_POLICY);
    load(null);
  }

  // Opening edits the selected custom scale, or starts a new one when a preset is selected. Unsaved notes still on
  // the pad win over both.
  function open() {
    if (!editing || !dirty()) load(CUSTOM_SCALE_ID.test(currentScale()) ? currentScale() : null);
    isOpen = true; panel.hidden = false; pencil.setAttribute('aria-expanded', 'true'); pencil.classList.add('active');
    pad.focus();
  }
  function close() {
    if (!isOpen) return;
    isOpen = false; panel.hidden = true; pencil.setAttribute('aria-expanded', 'false'); pencil.classList.remove('active');
    disarmDelete();
    if (panel.contains(document.activeElement)) document.activeElement.blur();
  }

  pad.addEventListener('input', render);
  name.addEventListener('input', render);
  pad.addEventListener('scroll', () => { gutter.scrollTop = pad.scrollTop; });
  panel.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); return; }
    if (e.key === 'Enter' && e.target === name) { e.preventDefault(); pad.focus(); }
  });
  panel.addEventListener('wheel', e => e.stopPropagation(), { passive: true });

  return {
    pencil, panel, open, close,
    get isOpen() { return isOpen; },
    // The rail's selection moved (the menu, or a delete): follow it if nothing unsaved is on the pad.
    selectionChanged(id) { if (isOpen && !dirty() && id !== editing) load(CUSTOM_SCALE_ID.test(id) ? id : null); },
  };
}
