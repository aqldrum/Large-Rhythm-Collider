// conduct-modulation.js — when the sky here cannot say a played chord in place, where should it glide? (Conductor). PURE.
// The frame follows the hands and the sky stays put (conductFrame), so this is the exception: thin places, few stars.
import { wrapOctaveCents } from '../audio/harmony-policy.js';

const fold = c => { let x = wrapOctaveCents(c); if (x > 600) x -= 1200; return x; };   // (−600, 600]
const sortedCents = tones => Float64Array.from(tones, wrapOctaveCents).sort();

// is any of these octave-wrapped, sorted tones within tolerance of `want`?
function has(tones, want, tolerance) {
  const n = tones.length; if (!n) return false;
  const w = wrapOctaveCents(want);
  let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (tones[m] < w) lo = m + 1; else hi = m; }
  const above = tones[lo % n] - w, below = w - tones[(lo + n - 1) % n];
  return (above < 0 ? above + 1200 : above) <= tolerance || (below < 0 ? below + 1200 : below) <= tolerance;
}

const wanted = (pcs, offset) => pcs.map(pc => (pc - 9) * 100 - offset);
function coverageOf(stars, wants, tolerance) {
  const counts = wants.map(w => stars.reduce((n, tones) => n + (has(tones, w, tolerance) ? 1 : 0), 0)), covered = counts.filter(n => n > 0);
  return { covered: covered.length, support: covered.length ? Math.min(...covered) : 0, total: counts.reduce((a, b) => a + b, 0) };
}

/** how a field says the pitch classes at a detune: { covered (of pcs), support (stars behind the thinnest covered one), total } */
export function chordCoverage(stars, pcs, offsetCents, toleranceCents = 15) {
  return coverageOf(stars.map(sortedCents), wanted(pcs, offsetCents), toleranceCents);
}

/**
 * stars: each sounding star's distinct tones in cents. → { modulationCents, covered, before } for a detune that says MORE
 * of the chord than the present one does, or null: everything is already there, or nowhere is better. Tried: every detune
 * that puts some tone of the field exactly on some played note. Best = most notes covered, then most stars behind the
 * thinnest, then the shortest glide. Two passes, because it runs on the frame: the whole field's tones as one list say
 * how many notes each detune covers; only the best of those are asked star by star.
 */
export function planConductShift({ stars, pcs, fundamentalCents = 0, modulationCents = 0, toleranceCents = 15 }) {
  if (!stars?.length || !pcs?.length) return null;
  const field = stars.map(sortedCents), now = coverageOf(field, wanted(pcs, fundamentalCents + modulationCents), toleranceCents);
  if (now.covered === pcs.length) return null;
  const union = [...new Set(field.flatMap(t => [...t]))], all = sortedCents(union), seen = new Set();
  let most = now.covered, tied = [];
  for (const c of union) for (const pc of pcs) {
    const shift = Math.round(fold((pc - 9) * 100 - c - fundamentalCents) * 10) / 10;
    if (seen.has(shift)) continue;
    seen.add(shift);
    let covered = 0;
    for (const w of wanted(pcs, fundamentalCents + shift)) if (has(all, w, toleranceCents)) covered++;
    if (covered > most) { most = covered; tied = [shift]; } else if (covered === most && covered > now.covered) tied.push(shift);
  }
  // the shortest glides of the best, enough to choose among
  tied.sort((a, b) => Math.abs(a - modulationCents) - Math.abs(b - modulationCents) || a - b);
  let best = null;
  for (const shift of tied.slice(0, 200)) {
    const { support } = coverageOf(field, wanted(pcs, fundamentalCents + shift), toleranceCents);
    if (!best || support > best.support) best = { shift, support };
  }
  return best ? { modulationCents: best.shift, covered: most, before: now.covered } : null;
}
