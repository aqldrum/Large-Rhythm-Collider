# Scaling order — raising the collider's ceiling

Branch `collider/scaling` (off `main` 9989b6b). Opened 2026-11-27 and agreed with Avery in the same thread: five steps, in this order.

## Why: what was measured

Measured in node on the real `LRCModule.js` (other loops copied faithfully). Times are main-thread time for one Generate.

| Onsets N | Example | Fraction search | Plot lighting prep | Tone-row mute scan (×2) | Total |
|---|---|---|---|---|---|
| 4k | 1009:1013:1019:1021 | 0.5 s | 0.05 s | 0.1 s | ~0.7 s |
| 11k | 4096:3125:2401:1331 | 1.3 s | 0.4 s | 0.8 s | ~2.5 s |
| 30k | 10007:10009:10037 | 3.6 s | 2.4 s | 5.2 s | ~11 s |
| 48k | 12007:12011:12037:12041 | 5.8 s | 6.5 s | 12.3 s | ~25 s |
| 120k | four ~30k primes | 14.5 s | 40 s | throws | minutes |

- The LCM costs 0.01 ms at any size. Composite + spaces take ~15 ms at 48k onsets.
- **N does not scale with the grid.** N = Σa − Σgcd(a,b) + Σgcd(a,b,c) − gcd(a,b,c,d) (inclusion–exclusion, verified against brute force).
- **The largest space is always the fundamental F = grid / fastest layer** (Avery). The first fastest-layer interval [0, grid/A) is never interrupted, because every other layer's first onset is at grid/b ≥ grid/A.
- **Precision:** past grid 2^53 (≈9.007e15; four coprime layers of about 9,700) N stays right but individual spaces drift by units. That breaks the palindrome and about doubles the apparent pitch count. Spaces are ≤ F, so they stay exact as long as F < 2^53, i.e. coprime layers up to about 208,000.

### Fraction search: what was and wasn't affected
`decimalToFraction` searches denominators ≤ 1000. The folded ratio F/(s·2^k) has a denominator that divides s·2^k ≤ F, so **any rhythm with F ≤ 1000 is provably exact**.

Exact audit on 2026-11-27:
- All 33,730 records in `Master Scale Registry` (2T–12T plus prime-jump) are exact, in both cardinality and ratio names.
- Every layer set with grid ≤ 100,000 and F > 1000 was swept: 146,784 rhythms. 21,387 of them need a denominator > 1000. Every one of those has **≥ 22 pitches**, and their counts were right while their names were approximations.
- The Codex (12T, the 372,138 count) is untouched.

## The five steps

1. **Exact integer core (LRCModule).**
   - `lcm` becomes `a / gcd · b`.
   - The composite comes from a k-way merge on exact fractions i/v (cross-multiplied, so no positions are needed).
   - Each space is computed exactly as (grid / lcm(v,w)) · (c·lcm/w − a·lcm/v). BigInt is used only for the grid and the per-pair factors, never per onset.
   - Ratio fractions come exactly from gcd plus octave folding, cached per distinct space.
   - Identity: for every grid ≤ 2^53, rhythm, layerMap, spaces and ratio floats are bit-for-bit as before, and fraction strings are identical whenever F ≤ 1000.
2. **Remove the quadratic passes.**
   - `calculateSpacesPlotByLayer` loses its `indexOf` and becomes one pass.
   - LRCVisuals lighting gets per-layer coordinate tables, with O(1) active-pulse and filtered-index lookups.
   - ToneRowPlayback: space→first-index and index→fraction tables replace `indexOf` and the `includes` mute scan.
   - Row-sized `Math.max(...)` spreads become loops.
   - Same outputs, including `globalSpacesIndex` keeping its first-occurrence meaning.
3. **Linear plot.**
   - The lights animation blits a snapshot of the last full draw instead of redrawing every dot each frame.
   - Above 2,000 dots, draw in batches by colour, culled to the canvas and deduplicated to half a pixel.
   - At or below 2,000 dots, drawing stays the per-dot code it is today.
4. **Playback.**
   - `scheduleWindow` binary-searches each layer's sorted start ticks when the window is shorter than a cycle (the old loop stays for longer windows), and plays in the old event order.
   - Per-note mute and fraction lookups become O(1).
5. **Calculator tier.**
   - The grid is shown as an exact BigInt string, and N comes from inclusion–exclusion.
   - F, the groupings, density, range and P/G are exact.
   - When F > 2^53, or N > `ENUMERATION_ONSET_LIMIT`, Generate shows the calculator numbers only and enumerates nothing.

## Rulings Avery still owes (defaults in place)
- `ENUMERATION_ONSET_LIMIT` = 1,000,000 onsets. Beyond it you get calculator numbers only.
- Do we want a softer tier (for example no lights or no tone-row playback above some N), or is the hard calculator cutoff enough?

## Seen and left alone (not in this order)
- PartitionsUI sequence mode builds about N block `div`s on every Generate once the window has been opened, even while it is closed.
- Up to five scale tables are rebuilt per Generate, each with R rows and per-row listeners. They need virtualising for very large R.
- ExpandedInfoView makes 3–4 copies of ~1 MB strings when open.
- Whole arrays are `console.log`'d (LRCHudController ~:1051, Reflections ~:1296). The console may keep them alive.
- LRCInterconsonance resets after ToneRowPlayback has already rendered the families, so the families panel can show the previous rhythm's.
- `globalSpacesIndex` is the first index with that space value, not the note's own index. Mute is still right because the same space means the same ratio, but anything that lights a dot by it lights the first twin.
- The lights' pulse times are baked when lighting is prepared, but `playbackStarted` changes `cycleDuration` without re-preparing them.

## Log
- 2026-11-27: Order written; all five steps built in the same session, on `collider/scaling` and uncommitted. `node "Core Interface/tests/assert-scaling.mjs"`: 96/96.
  - Old code is kept in `Core Interface/tests/fixtures/*-before.js`. The checks are identity against it plus exactness against BigInt brute force:
    - grid, rhythm, layer map, spaces, by-layer, ratios and mapping on 300 rhythms;
    - plot lights, active pulses and dot positions, and call-for-call drawing at ≤ 2000 dots;
    - mute for every index, the tone row, and 300 scheduler windows on each of three cycles.
- Generate's math path after the order (node; composite, spaces, by-layer, ratios, and the tone row twice):

  | Rhythm | Onsets | Pitches | Time | Before |
  |---|---|---|---|---|
  | 12007:12011:12037:12041 | 48,093 | 11,994 | 80 ms | ~25 s |
  | 30011:30013:30029:30047 | 120,097 | 33,563 | 209 ms | minutes, and a RangeError |
  | 99991:99989:99971:99961 | 399,909 | 96,645 | 895 ms | — |

  - 210011:210019:210023:210037 goes calculator-only in 0 ms (its F is 9.26e15, past 2^53).
- The new limits, in order:
  1. DOM: the scale tables (R rows, up to five copies, with per-row listeners) and Partitions' N block `div`s. Not measured; see "Seen and left alone".
  2. Canvas: not measured in node. The call counts are down to one fill per colour and one blit per light frame.
- Owed: Avery's browser pass. Look at:
  - 8:7:6:5 and a usual 12-tone rhythm: the plot and lights should look exactly as before;
  - 12007:12011:12037:12041: Generate should come back in well under a second, lights run smoothly, play;
  - 1000003:1000033:1000037:1000039: calculator only, with the exact grid in the HUD;
  - hover popups on a large rhythm, and Centrifuge and Hinges on one.
