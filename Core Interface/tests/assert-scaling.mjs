// assert-scaling.mjs — SCALING_ORDER.md (2026-11-27): the collider's math core and its hot loops, against
//   (a) the code before the order (fixtures/LRCModule-before.js) wherever that code was exact, and
//   (b) an exact BigInt brute force everywhere, including grids past 2^53.
// Run: node "Core Interface/tests/assert-scaling.mjs"

import fs from 'node:fs';
import path from 'node:path';
import { loadClass, ROOT } from '../../Composer/tests/site-scripts.mjs';
import { makeDom } from '../../Composer/tests/dom-stub.mjs';

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { if (ok) pass++; else fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !extra ? '' : `  — ${extra}`}`); };

const New = loadClass('Core Interface/LRCModule.js', 'LRCModule', makeDom());
const Old = loadClass('Core Interface/LRCModule.js', 'LRCModule', makeDom(),
  { source: fs.readFileSync(path.join(ROOT, 'Core Interface/tests/fixtures/LRCModule-before.js'), 'utf8') });

function run(M, layers) {
  const m = new M();
  const active = layers.filter(v => v > 0);
  m.currentGrid = m.calculateTotalLCM(...active);
  const { rhythm, layerMap } = m.generateCompositeRhythm(layers);
  m.currentCompositeRhythm = rhythm;
  const { spacesPlot, spacesLayerMap } = m.generateSpacesPlot(rhythm, m.currentGrid, layerMap);
  const byLayer = m.calculateSpacesPlotByLayer(spacesPlot, spacesLayerMap, layers);
  const ratios = m.generateRatiosWithFrequency(spacesPlot);
  return { m, grid: m.currentGrid, rhythm, layerMap, spacesPlot, spacesLayerMap, byLayer, ratios };
}

const g = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
function exact(layers) {
  const act = layers.filter(x => x > 0).map(BigInt);
  const grid = act.reduce((acc, v) => acc / g(acc, v) * v, 1n);
  const pos = new Set();
  for (const v of act) { const st = grid / v; for (let i = 0n; i < v; i++) pos.add(i * st); }
  const s = [...pos].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const spaces = s.map((p, i) => (i + 1 < s.length ? s[i + 1] : grid) - p);
  let F = spaces[0]; for (const x of spaces) if (x > F) F = x;
  const fold = (n, d) => { const k = g(n, d); n /= k; d /= k; while (n >= 2n * d) { if (n % 2n === 0n) n /= 2n; else d *= 2n; } return `${n}/${d}`; };
  return { grid, N: s.length, spaces, F, ratios: new Set(spaces.map(x => fold(F, x))) };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fractionsOf = r => r.ratios.ratios.map(x => x.fraction);

// ---- (a) identity with the old code wherever it was exact: grid ≤ 2^53 and fundamental ≤ 1000 ----
let rnd = 12345; const rand = n => (rnd = (rnd * 1103515245 + 12345) % 2147483648) % n;
const identityCases = [[8, 7, 6, 5], [12, 8, 0, 0], [5, 5, 3, 0], [1, 1, 1, 1], [7, 0, 0, 0], [16, 12, 9, 1], [119, 42, 15, 8], [25, 24, 0, 0], [26, 25, 10, 0], [19, 17, 13, 10]];
for (let i = 0; i < 300; i++) identityCases.push([2 + rand(60), 2 + rand(60), rand(40), rand(30)]);
let idSame = 0, idChecked = 0; const idBad = [];
for (const L of identityCases) {
  const a = run(New, L), b = run(Old, L);
  const F = a.spacesPlot.length ? Math.max(...a.spacesPlot) : 0;
  if (!(b.grid <= Number.MAX_SAFE_INTEGER) || F > 1000) continue;
  idChecked++;
  const ok = a.grid === b.grid && same(a.rhythm, b.rhythm) && same(a.layerMap, b.layerMap) && same(a.spacesPlot, b.spacesPlot)
    && same(a.spacesLayerMap, b.spacesLayerMap) && same(a.byLayer, b.byLayer) && same(a.ratios.ratios, b.ratios.ratios)
    && same([...a.ratios.spacesMapping], [...b.ratios.spacesMapping]);
  if (ok) idSame++; else if (idBad.length < 3) idBad.push(L.join(':'));
}
check(`identity: grid, rhythm, layerMap, spaces, by-layer, ratios and mapping as before (${idSame}/${idChecked} rhythms)`, idSame === idChecked && idChecked > 250, idBad.join(' '));

// identity of the spaces and by-layer (not fraction names) for larger exact grids with F > 1000
const bigSafe = [[1009, 1013, 1019, 1021], [4096, 3125, 2401, 1331], [97, 89, 83, 79], [24000, 18000, 15000, 10000]];
for (const L of bigSafe) {
  const a = run(New, L), b = run(Old, L);
  check(`identity of rhythm/spaces/by-layer, ${L.join(':')} (grid ${a.grid})`, a.grid === b.grid && same(a.rhythm, b.rhythm) && same(a.layerMap, b.layerMap) && same(a.spacesPlot, b.spacesPlot) && same(a.byLayer, b.byLayer));
}

// ---- (b) exact, against BigInt brute force ----
const exactCases = [[4096, 3125, 2401, 1331], [10007, 10009, 10037, 0], [10007, 10009, 10037, 10039], [12007, 12011, 12037, 12041], [20014, 30027, 40148, 50195], [30011, 30013, 30029, 30047], [6, 4, 4, 0]];
for (const L of exactCases) {
  const a = run(New, L), e = exact(L);
  const spacesExact = a.spacesPlot.length === e.spaces.length && a.spacesPlot.every((s, i) => BigInt(s) === e.spaces[i]);
  const fr = new Set(fractionsOf(a));
  const ratiosExact = fr.size === e.ratios.size && [...fr].every(x => e.ratios.has(x));
  check(`exact: ${L.join(':')} (grid ${e.grid}${e.grid > BigInt(Number.MAX_SAFE_INTEGER) ? ' > 2^53' : ''}) — N ${a.rhythm.length}/${e.N}, every space exact, ${fr.size}/${e.ratios.size} pitches by name`,
    a.rhythm.length === e.N && spacesExact && ratiosExact);
  const maxSpace = a.spacesPlot.reduce((x, y) => (x > y ? x : y));
  check(`  the largest space is the first, and it is grid / fastest layer`, a.spacesPlot[0] === maxSpace && BigInt(maxSpace) === e.grid / BigInt(Math.max(...L)));
  const byLayerCount = a.byLayer.reduce((s, l) => s + l.length, 0), expectCount = L.filter(v => v > 0).reduce((s, v) => s + v, 0);
  check(`  by-layer keeps every pulse (${byLayerCount}/${expectCount})`, byLayerCount === expectCount);
  check(`  onset count by inclusion–exclusion matches`, New.countOnsets(L) === e.N);
}

// lcm divides first
{
  const m = new New();
  check('lcm divides before multiplying (2^52 and 2^51·3: exact 3·2^52)', m.lcm(2 ** 52, 3 * 2 ** 51) === 3 * 2 ** 52);
  check('exact grid as a BigInt for six-digit primes', m.calculateTotalLCMExact(99991, 99989, 99971, 99961) === 99991n * 99989n * 99971n * 99961n);
}

// ---- speed: the passes that used to be quadratic ----
{
  const L = [12007, 12011, 12037, 12041];
  const t0 = performance.now(); const a = run(New, L); const ms = performance.now() - t0;
  check(`speed: 48k onsets through grid → ratios in ${ms.toFixed(0)} ms (was ~6,000 ms)`, ms < 1500 && a.rhythm.length === 48093);
}

// ======================= step 2/3: the Linear Plot's lights and draw, old against new =======================
const fixture = (f) => fs.readFileSync(path.join(ROOT, 'Core Interface/tests/fixtures', f), 'utf8');
function makeVisuals(source) {
  const dom = makeDom();
  const main = dom.withId('main', 'lrc-main'); const canvas = dom.document.createElement('canvas'); canvas.id = 'visualization-canvas'; main.append(canvas);
  const V = loadClass('Core Interface/LRCVisuals.js', 'LRCVisuals', dom, source ? { source } : {});
  const vis = new V();
  vis.canvas.style.width = '1200px'; vis.canvas.style.height = '600px'; vis.canvas.width = 1200; vis.canvas.height = 600;
  return { vis, ctx: vis.canvas.getContext('2d'), V };
}
const lightsKey = (vis) => JSON.stringify(vis.layerLightingSequences);
function feed(vis, r, layers) {
  vis.updateVisualization(r.spacesPlot, r.layerMap, layers, r.byLayer, r.rhythm, r.ratios.ratios, r.grid);
}
const plotCases = [[8, 7, 6, 5], [16, 12, 9, 1], [119, 42, 15, 8], [97, 89, 83, 79], [1009, 1013, 1019, 1021], [4096, 3125, 2401, 1331]];
for (const L of plotCases) {
  const r = run(New, L);
  const a = makeVisuals(null), b = makeVisuals(fixture('LRCVisuals-before.js'));
  const t0 = performance.now(); feed(a.vis, r, L); const tNew = performance.now() - t0;
  const t1 = performance.now(); feed(b.vis, r, L); const tOld = performance.now() - t1;
  check(`lights: every layer pulse finds the same coordinate, ${L.join(':')} (${r.rhythm.length} onsets; ${tNew.toFixed(0)} ms vs ${tOld.toFixed(0)} ms before)`, lightsKey(a.vis) === lightsKey(b.vis));
  check(`  dot positions as before (all ${a.vis.allDotPositions.length}, visible ${a.vis.dotPositions.length})`, JSON.stringify(a.vis.dotPositions) === JSON.stringify(b.vis.dotPositions) && JSON.stringify(a.vis.allDotPositions) === JSON.stringify(b.vis.allDotPositions));
  // a layer hidden, then the active pulses at many moments of the cycle
  for (const v of [a.vis, b.vis]) { v.showAllLayers = false; v.visibleLayers = new Set(['A', 'C']); v.drawPlot(); }
  let samePulses = true;
  for (let s = 0; s < 400 && samePulses; s++) {
    const t = (s * 9973.13) % a.vis.cycleDuration;
    samePulses = JSON.stringify(a.vis.getActiveLayerPulses(t)) === JSON.stringify(b.vis.getActiveLayerPulses(t));
  }
  check(`  active lights at 400 moments, with layers B and D hidden, as before`, samePulses);
  if (r.rhythm.length <= 2000) {
    for (const v of [a.vis, b.vis]) { v.showAllLayers = true; v.visibleLayers = new Set(['A', 'B', 'C', 'D']); }
    const ca = a.ctx.calls.length, cb = b.ctx.calls.length; a.vis.drawPlot(); b.vis.drawPlot();
    check(`  ≤ 2000 dots: the plot draws call for call as before`, JSON.stringify(a.ctx.calls.slice(ca)) === JSON.stringify(b.ctx.calls.slice(cb)));
  } else {
    const ca = a.ctx.calls.length; a.vis.drawPlot(); const calls = a.ctx.calls.slice(ca);
    const fills = calls.filter(c => c[0] === 'fill').length, arcs = calls.filter(c => c[0] === 'arc').length;
    check(`  > 2000 dots: batched — ${fills} fills (one per colour) and ${arcs} arcs for ${a.vis.dotPositions.length} dots`, fills <= 20 && arcs <= a.vis.dotPositions.length && arcs > 0);
  }
}
{
  const L = [12007, 12011, 12037, 12041], r = run(New, L), a = makeVisuals(null);
  const t0 = performance.now(); feed(a.vis, r, L); const ms = performance.now() - t0;
  check(`lights + plot at 48k onsets in ${ms.toFixed(0)} ms (the lights alone were ~6,500 ms)`, ms < 2000);
  a.vis.isAnimating = true; a.vis.drawPlot();
  const c0 = a.ctx.calls.length; a.vis.animateLights(); a.vis.isAnimating = false;
  const frame = a.ctx.calls.slice(c0);
  check(`a light frame blits the last draw instead of redrawing ${a.vis.dotPositions.length} dots (${frame.filter(c => c[0] === 'arc').length} arcs this frame)`, frame.some(c => c[0] === 'drawImage') && frame.filter(c => c[0] === 'arc').length < 100);
}

// ======================= step 2/4: playback's mute, tone row and scheduler, old against new =======================
const SSNew = loadClass('Playback/ScaleSelectionUI.js', 'ScaleSelectionUI', makeDom());
const SSOld = loadClass('Playback/ScaleSelectionUI.js', 'ScaleSelectionUI', makeDom(), { source: fixture('ScaleSelectionUI-before.js') });
const TRNew = loadClass('Playback/ToneRowPlayback.js', 'ToneRowPlayback', makeDom());
const TROld = loadClass('Playback/ToneRowPlayback.js', 'ToneRowPlayback', makeDom(), { source: fixture('ToneRowPlayback-before.js') });
const SchNew = loadClass('Playback/Scheduler.js', 'Scheduler', makeDom());
const SchOld = loadClass('Playback/Scheduler.js', 'Scheduler', makeDom(), { source: fixture('Scheduler-before.js') });

function playbackFor(TR, SS, r, layers, deselect) {
  const pb = Object.create(TR.prototype);
  Object.assign(pb, { spacesPlot: r.spacesPlot, spacesPlotByLayer: r.byLayer, currentRhythms: layers, maxFrequencyHz: 20000, fundamentalFreq: 110,
    availableRatios: r.ratios.ratios, noteToSpacesMapping: r.ratios.spacesMapping, selectedNotes: new Set(r.ratios.ratios.map(x => x.fraction)) });
  for (const f of deselect) pb.selectedNotes.delete(f);
  pb.scaleSelectionUI = new SS(pb);
  return pb;
}
for (const L of [[8, 7, 6, 5], [119, 42, 15, 8], [97, 89, 83, 79], [1009, 1013, 1019, 1021], [4096, 3125, 2401, 1331]]) {
  const r = run(New, L);
  const fr = r.ratios.ratios.map(x => x.fraction), deselect = fr.filter((_, i) => i % 3 === 1);
  const a = playbackFor(TRNew, SSNew, r, L, deselect), b = playbackFor(TROld, SSOld, r, L, deselect);
  let sameMute = true;
  for (let i = -1; i <= r.spacesPlot.length && sameMute; i++) sameMute = a.isNoteMutedBySelection(i) === b.isNoteMutedBySelection(i);
  check(`mute by selection: every index as before, ${L.join(':')} (a third of ${fr.length} pitches off)`, sameMute);
  const t0 = performance.now(); a.generateToneRowData(); const tNew = performance.now() - t0;
  const t1 = performance.now(); b.generateToneRowData(); const tOld = performance.now() - t1;
  check(`  tone row by layer as before (${tNew.toFixed(0)} ms vs ${tOld.toFixed(0)} ms)`, JSON.stringify(a.toneRowDataByLayer) === JSON.stringify(b.toneRowDataByLayer) && JSON.stringify(a.baseToneRowDataByLayer) === JSON.stringify(b.baseToneRowDataByLayer));

  // the scheduler: the same playNoteAtTime calls, window for window
  const sched = (Sch, pbx, cycleDuration) => {
    const calls = [];
    const p = Object.assign(Object.create(null), { currentRhythms: L, toneRowDataByLayer: pbx.toneRowDataByLayer, ticksPerSecond: 960, cycleDuration, secondsPerTick: 1 / 960,
      transportStartTime: 0, transportStartTick: 0, tempo: 1, layerStates: { a: 'A', b: 'B', c: 'C', d: 'D' },
      playNoteAtTime: (n, d, li, st, t, occ) => calls.push([n.index, li, +d.toFixed(9), +t.toFixed(9), occ]) });
    const s = new Sch(p); p.scheduler = s; s.prepareLayerEvents();
    return { s, p, calls };
  };
  for (const cyc of [2.5, 40, 0.1]) {
    const x = sched(SchNew, a, cyc), y = sched(SchOld, b, cyc);
    let start = 0; const cycle = x.p.cycleTicks;
    for (let w = 0; w < 300; w++) {
      const len = w % 50 === 49 ? cycle + 7 : 1 + ((w * 37) % 200);
      x.s.scheduleWindow(start, start + len); y.s.scheduleWindow(start, start + len); start += len;
    }
    check(`  scheduler: 300 windows over a ${cyc} s cycle (${cycle} ticks) play the same notes in the same order (${x.calls.length})`, JSON.stringify(x.calls) === JSON.stringify(y.calls) && x.calls.length > 0);
  }
}
{
  const L = [12007, 12011, 12037, 12041], r = run(New, L), a = playbackFor(TRNew, SSNew, r, L, []);
  const t0 = performance.now(); a.generateToneRowData(); const ms = performance.now() - t0;
  check(`tone row at 48k onsets in ${ms.toFixed(0)} ms (was ~6,000 ms, twice per generate)`, ms < 1000);
  const big = [30011, 30013, 30029, 30047], rb = run(New, big), pbBig = playbackFor(TRNew, SSNew, rb, big, []);
  let err = null; try { pbBig.generateToneRowData(); } catch (e) { err = e; }
  check(`tone row at 120k onsets builds (the spread threw a RangeError past ~120k)`, !err && pbBig.toneRowDataByLayer.reduce((s, l) => s + l.length, 0) === 120100, String(err));
}

// ======================= step 5: the calculator tier =======================
{
  const m = new New();
  const t1 = m.calculatorTier([1000003, 1000033, 1000037, 1000039]);
  check(`calculator only past the onset limit: 1000003:1000033:1000037:1000039 has ${t1.onsets.toLocaleString('en-US')} onsets, grid ${t1.gridExact}`, t1.calculatorOnly && t1.onsets === 4000109 && /onset limit/.test(t1.reason));
  const t2 = m.calculatorTier([210001, 210002, 210003, 210005]);
  check(`calculator only past a 2^53 fundamental: 210001:210002:210003:210005 (F ${t2.fundamentalExact}, ${t2.onsets} onsets)`, t2.calculatorOnly && /fundamental/.test(t2.reason) && t2.onsets < New.ENUMERATION_ONSET_LIMIT);
  const t3 = m.calculatorTier([99991, 99989, 99971, 99961]);
  check(`six-digit-grid primes 99991:99989:99971:99961 (grid ${t3.gridExact}) still enumerate: F ${t3.fundamentalExact} < 2^53`, !t3.calculatorOnly && t3.onsets === 399909);
}
async function generateIn(layers) {
  const dom = makeDom();
  const ids = ['layer-a', 'layer-b', 'layer-c', 'layer-d'];
  ids.forEach((id, i) => { const e = dom.withId('input', id); e.value = layers[i] ? String(layers[i]) : ''; });
  for (const id of ['grid-value', 'composite-length', 'composite-rhythm-display', 'spaces-plot-display']) dom.withId('div', id);
  const M = loadClass('Core Interface/LRCModule.js', 'LRCModule', dom);
  const m = new M(); const seen = [];
  dom.window.addEventListener('rhythmGenerated', (e) => seen.push(e.detail));
  m.generateRhythm();
  await new Promise(r => setTimeout(r, 5));
  return { m, seen, text: (id) => dom.document.getElementById(id).textContent };
}
{
  const g = await generateIn([1000003, 1000033, 1000037, 1000039]);
  const info = g.m.getRhythmInfoData();
  check(`generate, calculator only: modules get an empty row, the HUD numbers are exact`, g.seen.length === 1 && g.seen[0].spacesPlot.length === 0 && info.gridExact === (1000003n * 1000033n * 1000037n * 1000039n).toString() && info.compositeLength === 4000109 && info.fundamentalExact === (1000003n * 1000033n * 1000037n).toString());
  check(`  the composite panel says why, the grid reads exactly`, /Not listed/.test(g.text('composite-rhythm-display')) && g.text('grid-value') === info.gridExact);
  const s = await generateIn([12007, 12011, 12037, 12041]);
  const exactPositions = s.text('composite-rhythm-display').split(', ');
  check(`generate past 2^53 (12007:12011:12037:12041): listed, positions printed exactly (last ${exactPositions[exactPositions.length - 1]})`, !s.m.calculatorOnly && s.seen[0].spacesPlot.length === 48093 && BigInt(exactPositions[exactPositions.length - 1]) + BigInt(s.seen[0].spacesPlot[48092]) === 20902320111860809n);
  const o = await generateIn([8, 7, 6, 5]), om = o.m.getRhythmInfoData();
  check(`generate 8:7:6:5: the HUD numbers as before (grid 840, fundamental 105, 22 onsets)`, om.gridExact === '840' && om.fundamentalExact === '105' && om.compositeLength === 22 && o.text('grid-value') === '840' && o.text('composite-rhythm-display') === o.seen[0].compositeRhythm.join(', '));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
