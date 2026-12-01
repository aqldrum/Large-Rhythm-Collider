// chord-label.js — the on-screen chord name (flight-view's #cosmos-chord readout). Pure, no DOM, no audio.
//
// Two spellings, because modulation changes what the chord's root even IS:
//   MODULATION ON  → every solved root is retuned onto the fundamental (modulationCentsFor), so degree 0
//                    sounds at 1/1 = 220 Hz · 2^(fundamental/1200) and the chord walk is plain 12TET western
//                    harmony: name the root by its SOUNDING note. maj7 on degree 0 at fundamental 0 → Amaj7.
//   MODULATION OFF → the absolute frame: degree 0 sits on the solved sky root (e.g. 32/27), and the tones
//                    the field actually plays are just ratios. Name the root by the RATIO the loaded field
//                    sounds at the chord's root degree, then the quality: "32/27 7♯5".
// Roman numerals are gone on purpose: a modulation moves the root without playing it, so "IV" had no anchor.
import { CHORDS, CHORD_QUALITIES, GAIN_CEILING_CENTS } from '../audio/sky-walk.js';
import { HARMONY_SOURCES } from '../audio/harmony-policy.js';

// Degree 0 at fundamental 0 is ROOT_HZ = 220 Hz = A. Flats except F♯, the usual lead-sheet spelling.
const NOTE_NAMES = ['A', 'B♭', 'B', 'C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭'];
// The quality is set in small tracked CAPS beside a full-size root (the HUD's own label voice), so the two can
// never run together the way "AaugMaj7" did. Caps make a bare "M" ambiguous (major? minor?), so minor is spelled
// MIN and compound qualities get a space: m7 → MIN7, mMaj7 → MIN MAJ7, augMaj7 → AUG MAJ7, m7b5 → MIN7♭5.
// The bare major triad is just its root in note mode, but a bare ratio reads as a pitch, not a chord, so ratio
// mode keeps MAJ.
const QUALITY_CAPS = { maj: 'MAJ', mMaj7: 'MIN MAJ7', augMaj7: 'AUG MAJ7', q: 'QUARTAL' };
const accidentals = s => s.replace(/#/g, '♯').replace(/b(?=\d)/g, '♭');
const mod12 = n => ((n % 12) + 12) % 12;

function qualityText(chord, ratioMode) {
  const symbol = chord.qualitySymbol;
  if (symbol === 'maj' && !ratioMode) return '';
  if (QUALITY_CAPS[symbol]) return QUALITY_CAPS[symbol];
  const text = accidentals(symbol);   // ♭/♯ first: uppercasing would turn the flat's "b" into a B
  return /^m(?!aj)/.test(text) ? `MIN${text.slice(1).toUpperCase()}` : text.toUpperCase();
}

// The ratio the field is actually sounding at `degree`: the most common playable fraction across the audible
// stars' pools (folded at the current root), ties to the best-tuned. Null when no nearby star covers it.
export function dominantFraction(pools, degree) {
  const tally = new Map();
  for (const pool of pools || []) {
    const slot = pool?.[degree];
    if (!slot?.fraction || !(Math.abs(slot.dev) <= GAIN_CEILING_CENTS)) continue;
    const t = tally.get(slot.fraction) || { n: 0, dev: Infinity };
    t.n++; t.dev = Math.min(t.dev, Math.abs(slot.dev));
    tally.set(slot.fraction, t);
  }
  let best = null, bestT = null;
  for (const [fraction, t] of tally) {
    if (!bestT || t.n > bestT.n || (t.n === bestT.n && t.dev < bestT.dev)) { best = fraction; bestT = t; }
  }
  return best;
}

const nameOfPc = pc => NOTE_NAMES[mod12(pc - 9)];
/** a MIDI note's name and octave (60 = C4) */
export const noteName = note => `${nameOfPc(note)}${Math.floor(note / 12) - 1}`;

// A chord PLAYED into the Conductor, named by what was played (12EDO, so always by note, whatever MODULATION does): the
// bass is tried as the root first, then the other notes as a slash chord. Anything the vocabulary lacks is its notes.
export function conductLabel(pcs, bassPc) {
  const set = [...new Set(pcs.map(mod12))];
  for (const rootPc of [mod12(bassPc), ...set.filter(p => p !== mod12(bassPc)).sort((a, b) => mod12(a - bassPc) - mod12(b - bassPc))]) {
    const intervals = set.map(p => mod12(p - rootPc)).sort((a, b) => a - b).join();
    const found = CHORD_QUALITIES.find(q => [...q.intervals].sort((a, b) => a - b).join() === intervals);
    if (!found) continue;
    const root = nameOfPc(rootPc), quality = qualityText({ qualitySymbol: found.symbol }, false), slash = rootPc === mod12(bassPc) ? '' : `/${nameOfPc(bassPc)}`;
    return { root, quality, detail: slash, text: [root, quality, slash].filter(Boolean).join(' ') };
  }
  const notes = [...set].sort((a, b) => mod12(a - bassPc) - mod12(b - bassPc)).map(nameOfPc).join(' ');
  return { root: notes, quality: '', detail: '', text: notes };
}

// → { root, quality, detail, text } — `text` is the whole label (for aria + change detection); `quality` is caps,
// with no leading space (the renderer sets the gap).
//   chord           currentSkyChord(): { id, source, symbol }
//   modulationOn    currentModulation().on
//   fundamentalCents currentFundamental().cents (the rail FUNDAMENTAL transpose)
//   rootCents / rootFraction  currentSkyRoot() — the solved root, used only when the field has no ratio
//   pools           the audible stars' pools folded at that root (ratio mode only)
export function chordLabel({ chord, modulationOn, fundamentalCents = 0, rootCents = 0, rootFraction = '1/1', pools = [] }) {
  if (chord?.source === HARMONY_SOURCES.CONDUCT) return conductLabel(chord.pcs, chord.bassPc);
  const isScale = chord?.source === HARMONY_SOURCES.SCALE;
  const entry = isScale ? null : CHORDS[chord?.id];
  if (!isScale && !entry) return { root: '', quality: '', detail: '', text: '' };
  const degree = isScale ? 0 : entry.rootSemitone;
  let root, detail = '', quality;
  if (modulationOn) {
    const semis = degree + (Number(fundamentalCents) || 0) / 100;
    const nearest = Math.round(semis), off = Math.round((semis - nearest) * 100);
    root = NOTE_NAMES[mod12(nearest)];
    if (Math.abs(off) >= 3) detail = `${off > 0 ? '+' : '−'}${Math.abs(off)}¢`;
    quality = isScale ? chord.symbol : qualityText(entry, false);
  } else {
    root = dominantFraction(pools, degree) || (degree === 0 ? rootFraction : null);
    // No star nearby covers the chord root (rare — the walk favours covered chords): say where it is in cents
    // above 1/1 rather than invent a ratio.
    if (!root) root = `${Math.round((((rootCents + degree * 100) % 1200) + 1200) % 1200)}¢`;
    quality = isScale ? chord.symbol : qualityText(entry, true);
  }
  return { root, quality, detail, text: [root, quality, detail].filter(Boolean).join(' ') };
}
