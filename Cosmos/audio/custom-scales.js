// custom-scales.js — scales the listener types into the SCALE notepad (rail-view's pencil). Pure parsing plus a small
// localStorage-backed store; the store registers every saved scale with harmony-policy, so a custom scale is a Scale
// preset like any other from the menu down to the solver.
//
// One pitch per line (commas and spaces also separate), Scala-style `!` or `#` comments:
//   5/4  3:2       a ratio (a harmonic is a ratio too: 7/1)
//   700  386.3     cents: any plain number, with or without a c / ¢ suffix (Scala reads a bare whole number as a
//                  harmonic; Avery ruled that out 12-02 — 50, 100 and 200 all landing on 25/16 confuses people)
//   4\13           steps of an equal division of the octave
// Everything folds into one octave and the octave is implied: 1/1 is always there, and a typed 2/1 or 1200.0 is the
// same pitch class as it, so typing it (Scale Workshop's habit) does no harm.
import { targetedScale, registerCustomScales, CUSTOM_SCALE_ID, signedCircularCentsDistance } from './harmony-policy.js';

export const CUSTOM_SCALES_KEY = 'lrc.cosmos.customScales.v1';
export const MAX_CUSTOM_PITCHES = 128;

const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
const centsOf = (n, d) => 1200 * Math.log2(n / d);
const roundCents = c => Math.round(c * 1e6) / 1e6;
const foldCents = c => { const w = ((c % 1200) + 1200) % 1200; return roundCents(w) >= 1200 ? 0 : roundCents(w); };
export const formatCents = c => `${c.toFixed(1)}¢`;

// Fold a whole-number ratio into [1, 2) by exact factors of two, reduced: 3/1 → 3/2, 9/16 → 9/8, 2/1 → 1/1.
// Past 2^53 (n·2^k overflows) the exact form is dropped and only cents are kept.
export function foldRatio(n, d) {
  let num = n, den = d;
  while (num >= 2 * den) { if (num % 2 === 0) num /= 2; else den *= 2; }
  while (num < den) { if (den % 2 === 0) den /= 2; else num *= 2; }
  const g = gcd(num, den); num /= g; den /= g;
  return Number.isSafeInteger(num) && Number.isSafeInteger(den) ? `${num}/${den}` : null;
}

// One token → { cents, ratio?, kind } or { error }.
export function parsePitchToken(token) {
  const t = token.trim();
  let m;
  if ((m = t.match(/^(\d+)\s*[/:]\s*(\d+)$/))) {
    const n = +m[1], d = +m[2];
    if (!n || !d) return { error: 'a ratio needs two numbers above zero' };
    if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d)) return { error: 'number too large' };
    return { kind: 'ratio', cents: foldCents(centsOf(n, d)), ratio: foldRatio(n, d) };
  }
  if ((m = t.match(/^([-+]?(?:\d+\.?\d*|\.\d+))\s*(?:c|¢|cents?)?$/i))) {
    const c = +m[1];
    if (!Number.isFinite(c)) return { error: 'not a number' };
    return { kind: 'cents', cents: foldCents(c) };
  }
  if ((m = t.match(/^([-+]?\d+)\s*\\\s*(\d+)$/))) {
    const steps = +m[1], division = +m[2];
    if (!division) return { error: 'divide the octave by at least 1' };
    return { kind: 'edo', cents: foldCents(steps * 1200 / division) };
  }
  return { error: `can't read "${t}"` };
}

// The whole notepad → { pitches: [{ cents, ratio }] (1/1 first, ascending), lines: per-line feedback, errors }.
// lines[i] = { text, notes: [{ cents, ratio, kind, duplicate, octave }], errors: [string] } for line i.
export function parseScaleText(text) {
  const seen = new Map([[0, { cents: 0, ratio: '1/1' }]]);
  const lines = String(text ?? '').split(/\r?\n/).map(raw => {
    const body = raw.replace(/[!#].*$/, '');
    const feedback = { text: raw, notes: [], errors: [] };
    for (const token of body.split(/[,\s]+/).filter(Boolean)) {
      const pitch = parsePitchToken(token);
      if (pitch.error) { feedback.errors.push(pitch.error); continue; }
      const note = { ...pitch, octave: pitch.cents === 0, duplicate: false };
      if (seen.has(pitch.cents)) note.duplicate = !note.octave;
      else if (seen.size >= MAX_CUSTOM_PITCHES) { feedback.errors.push(`more than ${MAX_CUSTOM_PITCHES} notes`); continue; }
      else seen.set(pitch.cents, { cents: pitch.cents, ratio: pitch.ratio ?? null });
      feedback.notes.push(note);
    }
    return feedback;
  });
  const pitches = [...seen.values()].sort((a, b) => a.cents - b.cents);
  const errors = lines.flatMap((line, index) => line.errors.map(message => ({ line: index + 1, message })));
  return { pitches, lines, errors };
}

// The bed triad: 1/1, then the notes nearest a 5/4 and a 3/2 guide, each in a pool slot (nearest 100¢) of its own,
// since sky-root pins one target per slot. A scale of three notes or fewer is voiced whole.
const slotOf = c => Math.round(c / 100) % 12;
export function customBedTargets(targets) {
  if (targets.length <= 3) return [...targets];
  const bed = [0], slots = new Set([0]);
  for (const guide of [386.313714, 701.955001]) {
    let best = null;
    for (const t of targets) {
      if (slots.has(slotOf(t)) || bed.includes(t)) continue;
      if (best == null || Math.abs(signedCircularCentsDistance(t, guide)) < Math.abs(signedCircularCentsDistance(best, guide))) best = t;
    }
    if (best != null) { bed.push(best); slots.add(slotOf(best)); }
  }
  return bed.sort((a, b) => a - b);
}

export const customScaleNumber = id => Number(String(id).match(/^custom-(\d+)$/)?.[1]) || 0;
export const defaultCustomName = id => `Custom Scale ${customScaleNumber(id)}`;

// A saved record { id, name, text } → the frozen policy harmony-policy serves. Ratios ride along (for the readout)
// only when every note has an exact one.
export function customScalePolicy({ id, name, text }) {
  const { pitches } = parseScaleText(text);
  const targets = pitches.map(p => p.cents);
  const allRatios = pitches.every(p => p.ratio);
  const label = (String(name || '').trim() || defaultCustomName(id)).toUpperCase();
  return targetedScale(id, label, {
    ...(allRatios ? { ratios: pitches.map(p => p.ratio) } : { cents: targets }),
    bed: customBedTargets(targets),
  });
}

function defaultStorage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

export function loadCustomScales(storage) {
  if (!storage) return [];
  try {
    const blob = JSON.parse(storage.getItem(CUSTOM_SCALES_KEY) || 'null');
    if (!blob || blob.v !== 1 || !Array.isArray(blob.scales)) return [];
    return blob.scales.filter(s => s && CUSTOM_SCALE_ID.test(s.id) && typeof s.text === 'string')
      .map(s => ({ id: s.id, name: typeof s.name === 'string' ? s.name : '', text: s.text }));
  } catch { return []; }
}

// The store: the saved records, in creation order. Every change re-registers the policies and tells subscribers.
export function createCustomScaleStore({ storage = defaultStorage() } = {}) {
  let records = loadCustomScales(storage);
  const listeners = new Set();
  const publish = () => {
    registerCustomScales(records.map(customScalePolicy));
    if (storage) { try { storage.setItem(CUSTOM_SCALES_KEY, JSON.stringify({ v: 1, scales: records })); } catch { /* quota / private mode */ } }
    for (const fn of listeners) { try { fn(); } catch {} }
  };
  registerCustomScales(records.map(customScalePolicy));
  return {
    list: () => records.map(r => ({ ...r })),
    get: id => { const r = records.find(rec => rec.id === id); return r ? { ...r } : null; },
    nextId: () => `custom-${records.reduce((max, r) => Math.max(max, customScaleNumber(r.id)), 0) + 1}`,
    // Save a new scale (no id, or an unknown one) or replace an existing one. Returns the stored record.
    save({ id, name = '', text = '' }) {
      const record = { id: CUSTOM_SCALE_ID.test(id) ? id : this.nextId(), name: String(name).trim(), text: String(text) };
      const index = records.findIndex(r => r.id === record.id);
      records = index < 0 ? [...records, record] : records.map((r, i) => i === index ? record : r);
      publish();
      return { ...record };
    },
    remove(id) {
      const before = records.length;
      records = records.filter(r => r.id !== id);
      if (records.length !== before) publish();
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

// The page's store. Created on import so saved scales are registered before the rail restores a stored choice.
export const customScales = createCustomScaleStore();
