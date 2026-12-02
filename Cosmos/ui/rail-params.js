// Cosmos/ui/rail-params.js — Phase 1: the single owner of the knob rail's parameter state.
//
// Deliberately boring and ENGINE-AGNOSTIC: defaults, clamps, curve mappings (normalized knob position ↔
// engine value), a change-listener API, and a localStorage round-trip on the PERSISTED subset (decision 8).
// Every Phase-2 knob and the engine binding are thin subscribers — no param carries its own state machine.
// This module imports nothing from cosmos-audio so it stays pure and headless-testable; flight-view (Phase 2)
// forwards changes to the engine setters via subscribe(), and reads values back for each knob's readout.

// Bump to discard incompatible stored state. v2 (2026-07-29, the ownership transfer): every v1 blob was
// written while the AUDIO LAB still owned the engine and the rail was gestures-only, so its stored values
// are not what the rail now RESTORES on entry — a v1 `mix: 0` (the old pure-bed default) would come up
// ambient-only, and a v1 SPEED was stored against an uncalibrated knob. Discarding is the point of the key.
// v3 (2026-07-30, the RICHNESS detent): RICHNESS changed UNITS, from a [0,0.18] sky-reach weight to a 1–4
// vocabulary-ceiling stop. A stored v2 `richness: 0.05` is a legal-looking number in the new domain that
// clamps to stop 1 — triads only — so a returning listener would silently come up with the narrowest
// vocabulary they never chose. A unit change with an overlapping domain is exactly what this key is for.
// v4 replaces the retired DENSITY/DWELL product state with the harmony-source, scale, and ROW 1/1 policy.
export const RAIL_SCHEMA_VERSION = 4;
// One-time moves of stored VALUES, inside a schema (no knob is discarded). A blob carries the number of moves it has been
// through (`m`; absent = 0), so a choice made after a move sticks. 1 (2026-12-01): Drops became the page default, and every
// blob stores every param, so a stored classic was almost always the old default rather than a pick — it moves to glass.
export const RAIL_MIGRATION = 1;
export const RAIL_STORAGE_KEY = 'lrc.cosmos.rail.v1';   // storage NAMESPACE (stable); the blob's `v` field gates schema

// curve: how a normalized knob position [0,1] maps to the engine VALUE this module stores.
//   linear — even in value. (Cents are already log-of-frequency, so FUNDAMENTAL is linear-in-cents, which
//            IS the plan's "log for FUNDAMENTAL": the knob travels evenly in pitch.)
//   log    — even in ratio; min and max must both be > 0. SPEED's perceived tempo travels evenly.
//   detent — a small set of integer stops (RICHNESS 1/2/3/4).
//   bool   — a toggle (modulation, ROW 1/1; the transient mute / hold / MIDI-out).
//   choice — one of a fixed string vocabulary.
// group/label/unit are UI hints the rail (Phase 2) reads; this module never touches the DOM.
export const RAIL_PARAMS = Object.freeze({
  // ── persisted musical knobs (decision 8) — the shipped rail, grouped pitch / time / harmony / texture ──
  volume:      { default: 0.85, min: 0,     max: 1,    curve: 'linear', persist: true,  unit: '',         group: 'texture',   label: 'VOLUME' },
  fundamental: { default: 0,    min: -1200, max: 1200, curve: 'linear', persist: true,  unit: '¢',        group: 'pitch',     label: 'PITCH' },
  speed:       { default: 2.5,  min: 0.5,   max: 64,   curve: 'log',    persist: true,  unit: ' notes/s', group: 'time',      label: 'SPEED' },
  // RICHNESS is a DETENT over the chord vocabulary's cardinality tiers (2026-07-30), not a weight — Avery
  // heard the old linear knob as "~3–4 discrete musical levels, not a continuum", and it was, because an
  // incentive can only re-weight a vocabulary it cannot shrink. `stops` are the readout labels; the engine's
  // RICHNESS_LEVELS (sky-walk.js) is the authority on what each one admits.
  // Three stops since 2026-09-27 (9ths and 11–13 merged into EXT.). No schema bump: a stored 4 clamps to 3,
  // which is exactly its old vocabulary, and a stored 3 only gains the 6-note chords.
  richness:    { default: 3,    min: 1,     max: 3,    curve: 'detent', persist: true,  unit: '',         group: 'harmony',   label: 'RICHNESS',
                 stops: ['triads', '7ths', 'ext.'] },
  // MIX 0.8 = rows-forward blend (Avery, 2026-07-29): rows are the identity, the bed audible underneath as a
  // wash. The pre-transfer engine came up at 1.0 (pure rows) because the audio lab's entry default selected
  // culled-grid-rows; 0.8 is the deliberate replacement now that the rail owns entry state.
  mix:         { default: 0.8,  min: 0,     max: 1,    curve: 'linear', persist: true,  unit: '',         group: 'texture',   label: 'BED/ROWS' },
  space:       { default: 0.5,  min: 0,     max: 1,    curve: 'linear', persist: true,  unit: '',         group: 'texture',   label: 'SPACE' },
  harmonySource: { default: 'chord-walk', curve: 'choice', choices: ['chord-walk', 'scale'], persist: true, group: 'harmony', label: 'HARMONY SOURCE' },
  scale:       { default: 'diatonic-major', curve: 'choice', choices: ['chromatic', 'diatonic-major', 'just-major', 'harmonic-8-16', 'subharmonic-16-8',
                 'hexany-1357', 'slendro-7', 'maqam-rast', 'maqam-bayati', 'gong-pentatonic', 'thai-7edo'], persist: true, group: 'harmony', label: 'SCALE',
                 // A custom scale (custom-scales.js) is also a legal stored value. Whether it still EXISTS is the rail's
                 // check at entry (rail-view applyRailToEngine), since the scales live in their own storage.
                 accepts: /^custom-\d+$/ },
  rowFundamental: { default: true, curve: 'bool', persist: true, group: 'advanced', label: 'ROW 1/1' },
  // Default ON — carries the `f54198c` lab entry default forward (see MODULATION_DEFAULT in cosmos-audio.js).
  modulation:  { default: true,                        curve: 'bool',   persist: true,                    group: 'advanced',  label: 'MODULATION' },
  // VOICE — the synthesis palette (Cosmos/audio/instruments/). Labels (2026-12-01): classic = Arcade,
  // glass = Drops, warm = Brass; the ids are what is stored. Drops is the page default (a first visit, or an old v4
  // blob that predates this key). The engine's own fallback for an unknown id stays classic. Persisted like the
  // other musical choices; adding it needed NO schema bump because an older blob simply lacks the key.
  // (The temporary warm-v1 A/B pill was dropped 2026-09-27 once the new Warm was signed off; a stored
  // 'warm-v1' folds back to the default like any unknown choice.)
  instrument:  { default: 'glass', curve: 'choice', choices: ['classic', 'glass', 'warm'], persist: true,  group: 'harmony',   label: 'VOICE' },
  // ── transient (entry always resets these; they never enter localStorage) ──
  mute:        { default: false,                       curve: 'bool',   persist: false,                   group: 'transport', label: 'MUTE' },
  hold:        { default: false,                       curve: 'bool',   persist: false,                   group: 'transport', label: 'HOLD' },
  midiOut:     { default: false,                       curve: 'bool',   persist: false,                   group: 'advanced',  label: 'MIDI OUT' },
});

const clampNum = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Coerce/clamp a raw value into a spec's legal domain — the STORAGE form the module keeps.
export function clampParam(spec, raw) {
  if (spec.curve === 'bool') return !!raw;
  if (spec.curve === 'choice') return spec.choices.includes(raw) || (typeof raw === 'string' && spec.accepts?.test(raw)) ? raw : spec.default;
  const n = Number(raw);
  if (!Number.isFinite(n)) return spec.default;
  if (spec.curve === 'detent') return clampNum(Math.round(n), spec.min, spec.max);   // integer stops
  return clampNum(n, spec.min, spec.max);
}

// Normalized knob position [0,1] → engine value.
export function normToValue(spec, pos) {
  const p = clampNum(Number.isFinite(+pos) ? +pos : 0, 0, 1);
  if (spec.curve === 'bool') return p >= 0.5;
  if (spec.curve === 'choice') return spec.choices[Math.round(p * (spec.choices.length - 1))] ?? spec.default;
  if (spec.curve === 'log') return spec.min * (spec.max / spec.min) ** p;
  if (spec.curve === 'detent') return spec.min + Math.round(p * (spec.max - spec.min));
  return spec.min + p * (spec.max - spec.min);
}

// Engine value → normalized knob position [0,1] (inverse of normToValue, within the same domain).
export function valueToNorm(spec, value) {
  if (spec.curve === 'bool') return value ? 1 : 0;
  if (spec.curve === 'choice') return Math.max(0, spec.choices.indexOf(clampParam(spec, value))) / Math.max(1, spec.choices.length - 1);
  const v = clampParam(spec, value);
  if (spec.curve === 'log') return Math.log(v / spec.min) / Math.log(spec.max / spec.min);
  return (v - spec.min) / (spec.max - spec.min);   // linear and detent share the affine inverse
}

// Pure: parse a stored blob, discarding anything from an incompatible schema (or corrupt JSON) so a stale
// layout can never inject bad values. Returns only the raw persisted params; the caller re-clamps each.
export function deserializeRail(raw) {
  if (typeof raw !== 'string' || !raw) return { params: {}, discarded: false, reason: 'empty' };
  let blob;
  try { blob = JSON.parse(raw); } catch { return { params: {}, discarded: true, reason: 'corrupt' }; }
  if (!blob || blob.v !== RAIL_SCHEMA_VERSION || typeof blob.params !== 'object' || !blob.params) {
    return { params: {}, discarded: true, reason: 'schema' };
  }
  const params = { ...blob.params };
  if (!(blob.m >= 1) && params.instrument === 'classic') params.instrument = 'glass';
  return { params, discarded: false, reason: 'ok' };
}

function defaultStorage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

export class RailParams {
  // storage: a Web-Storage-like { getItem, setItem } (injectable for tests); null disables persistence.
  constructor({ storage, key = RAIL_STORAGE_KEY } = {}) {
    this.specs = RAIL_PARAMS;
    this.key = key;
    this.storage = storage !== undefined ? storage : defaultStorage();
    this.listeners = new Set();
    this.state = {};
    for (const [name, spec] of Object.entries(this.specs)) this.state[name] = spec.default;
    this._loadPersisted();
  }

  has(name) { return name in this.specs; }
  spec(name) { return this.specs[name]; }
  get(name) { return this.state[name]; }
  getAll() { return { ...this.state }; }
  norm(name) { const spec = this.specs[name]; return spec ? valueToNorm(spec, this.state[name]) : 0; }

  // Set an engine value (clamped to the spec). No-ops — including a set to the current value — never notify
  // or persist, so an engine subscriber isn't re-driven every frame. Returns the clamped value. `persist: false`
  // still notifies (audio stays live) but skips the localStorage write — the knob DRAG passes it per move and
  // flushes once on release via persistNow(), so a continuous drag is one write, not one per mousemove.
  set(name, value, { silent = false, persist = true } = {}) {
    const spec = this.specs[name];
    if (!spec) return undefined;
    const clamped = clampParam(spec, value);
    if (this.state[name] === clamped) return clamped;
    this.state[name] = clamped;
    if (spec.persist && persist) this._persist();
    if (!silent) this._notify(name, clamped, spec);
    return clamped;
  }

  // Set from a normalized knob position [0,1] through the param's curve.
  setNorm(name, pos, opts) {
    const spec = this.specs[name];
    return spec ? this.set(name, normToValue(spec, pos), opts) : undefined;
  }

  reset(name) {
    if (name) return this.set(name, this.specs[name].default);
    for (const n of Object.keys(this.specs)) this.set(n, this.specs[n].default);
    return undefined;
  }

  // Subscribe to changes: fn(name, value, spec). emitNow replays every current value once, so an engine
  // binding subscribing at startup pushes the persisted state straight through to the setters. Returns an
  // unsubscribe function.
  subscribe(fn, { emitNow = false } = {}) {
    this.listeners.add(fn);
    if (emitNow) for (const [name, spec] of Object.entries(this.specs)) fn(name, this.state[name], spec);
    return () => this.listeners.delete(fn);
  }

  // The persisted subset (decision 8) as a versioned JSON string — transient params are excluded.
  serialize() {
    const params = {};
    for (const [name, spec] of Object.entries(this.specs)) if (spec.persist) params[name] = this.state[name];
    return JSON.stringify({ v: RAIL_SCHEMA_VERSION, m: RAIL_MIGRATION, params });
  }

  _notify(name, value, spec) { for (const fn of this.listeners) { try { fn(name, value, spec); } catch {} } }

  // Force a write of the persisted subset now — the knob drag's release flush (see set's `persist: false`).
  persistNow() { this._persist(); }

  _persist() {
    if (!this.storage) return;
    try { this.storage.setItem(this.key, this.serialize()); } catch { /* private-mode / quota — never break audio */ }
  }

  _loadPersisted() {
    if (!this.storage) return;
    let raw;
    try { raw = this.storage.getItem(this.key); } catch { return; }
    const { params } = deserializeRail(raw);
    for (const [name, value] of Object.entries(params)) {
      const spec = this.specs[name];
      if (spec && spec.persist) this.state[name] = clampParam(spec, value);   // never load transient state
    }
  }
}

// The shared rail owned by the running instrument; flight-view wires it to the engine in Phase 2.
export const railParams = new RailParams();
