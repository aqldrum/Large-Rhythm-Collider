// chord-collector.js — played MIDI notes in, the chord the sky should tune to out (Conductor, 2026-12-01).
// PURE: no Web MIDI, no timers; every call carries its own time in ms and the caller polls.
//
//   • Notes struck within `settleMs` of each other are one gesture (a rolled chord may take up to `maxGatherMs`).
//   • The chord is the gesture plus every key still down: a held left hand counts, and so does one note added to a held
//     shape. Keys are what count, not the sustain pedal.
//   • A chord LATCHES: letting go changes nothing. Fewer than `minPitchClasses` sounding pitch classes is not a chord,
//     so a bass run or a melody leaves the sky alone.
//   • Legato fingers overlap. A key of the PREVIOUS shape let go within `reviseMs` of the new chord is taken back out.
// `minPitchClasses` 3 and the times are proposed, not ruled.

const A_PITCH_CLASS = 9;   // 1/1 is 220 Hz, A3
const pc = note => ((note % 12) + 12) % 12;

/** a raw MIDI message → { type: 'on' | 'off' | 'alloff', note, velocity (0–1), channel (0–15) }, or null */
export function parseMidi(data) {
  if (!data || data.length < 2) return null;
  const status = data[0] & 0xf0, channel = data[0] & 0x0f, note = data[1] & 0x7f, value = (data[2] ?? 0) & 0x7f;
  if (status === 0x90 && value > 0) return { type: 'on', note, velocity: value / 127, channel };
  if (status === 0x80 || status === 0x90) return { type: 'off', note, velocity: 0, channel };
  if (status === 0xb0 && (note === 120 || note === 123)) return { type: 'alloff', note: -1, velocity: 0, channel };
  return null;
}

export function createChordCollector({ settleMs = 60, maxGatherMs = 180, reviseMs = 150, minPitchClasses = 3 } = {}) {
  const held = new Set();
  let gather = null;    // { first, last, notes: Map(note → velocity) } while a gesture is still arriving
  let revise = null;    // { until, notes: Set, velocity, at } after a chord, for legato releases
  let chord = null;

  const dueAt = () => (gather ? Math.min(gather.last + settleMs, gather.first + maxGatherMs) : Infinity);

  function commit(notes, { velocity, at, revised }) {
    const sorted = [...notes].sort((a, b) => a - b), pcs = [...new Set(sorted.map(pc))].sort((a, b) => a - b);
    if (pcs.length < minPitchClasses) return null;
    const bassPc = pc(sorted[0]);
    if (chord && chord.bassPc === bassPc && chord.pcs.join() === pcs.join()) { chord = Object.freeze({ ...chord, notes: Object.freeze(sorted) }); return null; }
    chord = Object.freeze({ pcs: Object.freeze(pcs), bassPc, notes: Object.freeze(sorted), velocity, at, revised });
    return chord;
  }

  /** the chord due by now, if any → the chord, or null when nothing changed */
  function poll(tMs) {
    if (!gather || tMs < dueAt()) return null;
    const g = gather, vs = [...g.notes.values()], velocity = vs.reduce((a, b) => a + b, 0) / vs.length;
    gather = null;
    const struck = new Set(g.notes.keys());
    revise = { until: g.last + settleMs + reviseMs, notes: struck, velocity, at: g.first };
    return commit(new Set([...held, ...struck]), { velocity, at: g.first, revised: false });
  }

  return {
    poll,
    /** when poll next has something to do (ms), or Infinity */
    nextDue: dueAt,
    get chord() { return chord; },
    get heldNotes() { return [...held].sort((a, b) => a - b); },
    noteOn(note, velocity, tMs) {
      const out = poll(tMs);
      held.add(note);
      if (!gather) gather = { first: tMs, last: tMs, notes: new Map() };
      gather.notes.set(note, velocity); gather.last = tMs;
      return out;
    },
    noteOff(note, tMs) {
      let out = poll(tMs);
      const was = held.delete(note);
      if (was && revise && !gather && tMs <= revise.until) {   // the new shape's own keys stay in, being in revise.notes
        out = commit(new Set([...held, ...revise.notes]), { velocity: revise.velocity, at: revise.at, revised: true }) ?? out;
      }
      return out;
    },
    /** a port went away or sent all-notes-off: nothing is held, a gesture in flight is dropped, the chord stays */
    releaseAll() { held.clear(); gather = null; revise = null; },
    /** HARMONY switched off: forget the chord too */
    reset() { held.clear(); gather = null; revise = null; chord = null; },
  };
}

/**
 * Where a played chord sits in the sky's own frame: { rootCents, targets } for matchHarmonyTarget and
 * normalizeHarmonyPolicy({ chordTargets: targets }). The bass note is the frame's root. `offsetCents` is everything the
 * sky is already detuned by (totalDetuneCents: FUNDAMENTAL + MODULATION), so what SOUNDS lands on 12EDO at A = 220 Hz
 * whatever those knobs say. The frame moves; the sky is not retuned.
 */
export function conductFrame({ pcs, bassPc }, offsetCents = 0) {
  const offset = Number.isFinite(offsetCents) ? offsetCents : 0;
  const root = (bassPc - A_PITCH_CLASS) * 100 - offset;
  return {
    rootCents: ((root % 1200) + 1200) % 1200,
    targets: pcs.map(p => pc(p - bassPc) * 100).sort((a, b) => a - b),
  };
}
