// Assertions for the STAGED quality-tier change (2026-11-27). Field report: flying at Low, a tap on High made
// the audio distort and stutter — in other apps too — because every budget (HRTF on every star, 8 → 20 stars,
// two long rooms, unparking, 1 → 6 solver shards, DPR 2, uncapped fps, a bloom re-fetch) landed in one instant.
// engine/tier-ramp.js now plans the change as stages: cuts at once, dearer budgets a small step at a time, audio
// first, holding while the main thread is strained. The row player migrates panning one quiet star at a time.
import { planTierRamp, createTierRamp, hasCut, RAMP_STEP_MS, RAMP_MAX_HOLD_MS, RAMP_ROW_STAR_STEP, RAMP_DPR_STEP, RAMP_POOL_STEP } from '../engine/tier-ramp.js';
import { QUALITY_TIERS as T, QUALITY_ORDER, ROW_PANNING_ORDER, REVERB_ORDER } from '../engine/cosmos-quality.js';
import { SpatialGridRowPlayer, PANNING_MIGRATE_GAP, PANNING_MIGRATE_WAIT } from '../audio/spatial-grid-row-player.js';
import { getRecipe } from '../../Audio/voices/recipes.js';

let PASS = true;
const check = (name, ok, detail = '') => {
  PASS = PASS && ok;
  console.log(`  ${ok ? '✓' : '✗ FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};
const BUDGET_KEYS = Object.keys(T.high).filter(k => k !== 'id' && k !== 'label');
const rank = (key, v) => key === 'rowPanning' ? ROW_PANNING_ORDER.indexOf(v) : key === 'reverb' ? REVERB_ORDER.indexOf(v)
  : key === 'parkMutedEngine' ? (v ? 0 : 1) : v;
const sameBudgets = (a, b) => BUDGET_KEYS.every(k => a[k] === b[k]);
const AUDIO_KEYS = ['reverb', 'rowPanning', 'rowActiveStars', 'rowPrewarmStars', 'parkMutedEngine'];
const changed = (a, b) => BUDGET_KEYS.filter(k => a[k] !== b[k]);

console.log('═══ COSMOS TIER RAMP — a quality change, staged ═══');

console.log('\n[1] Low → High (the field report) is a climb, not a jump');
{
  const stages = planTierRamp(T.low, T.high);
  check(`planned as ${stages.length} stages, the last exactly High`, stages.length > 8 && sameBudgets(stages.at(-1), T.high) && stages.every(s => s.id === 'high'));
  let monotone = true, small = true, audioFirst = true, oneThing = true;
  let prev = T.low, audioDone = false;
  for (const s of stages) {
    for (const k of BUDGET_KEYS) if (rank(k, s[k]) < rank(k, prev[k])) monotone = false;
    if (s.rowActiveStars - prev.rowActiveStars > RAMP_ROW_STAR_STEP) small = false;
    if (s.poolCap - prev.poolCap > RAMP_POOL_STEP) small = false;
    if (s.dprCap - prev.dprCap > RAMP_DPR_STEP + 1e-9) small = false;
    const keys = changed(prev, s);
    const audio = keys.filter(k => AUDIO_KEYS.includes(k)), other = keys.filter(k => !AUDIO_KEYS.includes(k));
    if (audio.length && audioDone) audioFirst = false;
    if (other.length) audioDone = true;
    if (audio.length && other.length) oneThing = false;
    prev = s;
  }
  check('every stage only ever adds work (never dips below the one before)', monotone);
  check(`small steps: ≤${RAMP_ROW_STAR_STEP} row stars, ≤${RAMP_POOL_STEP} solver shard, ≤${RAMP_DPR_STEP} DPR per stage`, small);
  check('all the audio arrives before any drawing/solving budget rises', audioFirst);
  check('no stage raises audio and drawing/solving together', oneThing);
  check('the two rooms and the HRTF panning are separate stages', stages[0].reverb === 'split' && stages[0].rowPanning === 'equalpower' && stages[1].rowPanning === 'HRTF');
  check('the bloom range re-fetch (the heaviest single step) is the very last stage',
    stages.slice(0, -1).every(s => s.bloomMaxRange === T.low.bloomMaxRange) && stages.at(-1).bloomMaxRange === Infinity);
  const ms = (stages.length - 1) * RAMP_STEP_MS;
  check(`unstrained, the whole climb takes ${(ms / 1000).toFixed(1)} s (under 10 s)`, ms < 10000);
}

console.log('\n[2] Down is immediate; every pair of tiers lands exactly');
{
  const down = planTierRamp(T.high, T.low);
  check('High → Low is ONE stage: every cut at once', down.length === 1 && sameBudgets(down[0], T.low));
  let exact = true, bounded = true;
  for (const a of QUALITY_ORDER) for (const b of QUALITY_ORDER) {
    if (a === b) continue;
    const stages = planTierRamp(T[a], T[b]);
    if (!stages.length || !sameBudgets(stages.at(-1), T[b])) exact = false;
    for (const s of stages) for (const k of BUDGET_KEYS) {
      const lo = Math.min(rank(k, T[a][k]), rank(k, T[b][k])), hi = Math.max(rank(k, T[a][k]), rank(k, T[b][k]));
      if (rank(k, s[k]) < lo || rank(k, s[k]) > hi) bounded = false;
    }
  }
  check('every one of the 12 tier pairs ends exactly on its target', exact);
  check('no stage ever leaves the range between the two tiers', bounded);
  check('planning to the tier already applied is empty', planTierRamp(T.medium, T.medium).length === 0);
}

console.log('\n[3] The runner: spacing, holding under strain, reversing mid-climb');
{
  const applied = [];
  const ramp = createTierRamp({ apply: s => applied.push(s) });
  ramp.jump(T.low);
  check('jump (flight entry) applies the tier whole', applied.length === 1 && sameBudgets(applied[0], T.low) && !ramp.busy);
  let t = 1000;
  ramp.start(T.high, t);
  check('a tap applies the first stage at once', applied.length === 2 && applied[1].reverb === 'split' && ramp.busy);
  for (let f = 0; f < 10; f++) { t += 16; ramp.tick(t); }
  check(`…and no second stage before ${RAMP_STEP_MS} ms`, applied.length === 2);
  while (t < 1000 + RAMP_STEP_MS + 20) { t += 16; ramp.tick(t); }
  check('…then the next one', applied.length === 3);
  // Strain: frames 120 ms apart (≈ 8 fps). The smoothed gap climbs past the threshold and the climb holds.
  const before = applied.length;
  for (let f = 0; f < 15; f++) { t += 120; ramp.tick(t); }
  const heldAt = applied.length;
  check('a strained main thread holds the climb', heldAt <= before + 1 && ramp.stats.holds >= 1, `${heldAt - before} stages under strain`);
  for (let f = 0; f < Math.ceil(RAMP_MAX_HOLD_MS / 120) + 2; f++) { t += 120; ramp.tick(t); }
  check(`…but never for more than ${RAMP_MAX_HOLD_MS / 1000} s a stage (the listener's tier still arrives)`, applied.length > heldAt);
  for (let f = 0; f < 40; f++) { t += 16; ramp.tick(t); }   // back to smooth frames
  const mid = ramp.applied;
  check('mid-climb', ramp.busy && mid.poolCap < T.high.poolCap);
  ramp.start(T.low, t);
  check('reversing mid-climb lands Low at once (cuts never wait)', sameBudgets(ramp.applied, T.low) && !ramp.busy);
  ramp.start(T.high, t + 5);
  check('re-tapping up right after keeps the spacing (no stacked upward stages)', sameBudgets(ramp.applied, T.low) && ramp.busy);
  for (let u = t + 16; u <= t + 5 + RAMP_STEP_MS + 16; u += 16) ramp.tick(u);
  t += 5 + RAMP_STEP_MS + 16;
  check('…and resumes on schedule', ramp.applied.reverb === 'split');
  ramp.tick(t + 5000);   // a hidden tab: one huge gap is not strain
  check('a hidden-tab gap is not read as strain', ramp.frameGap < 60, `${ramp.frameGap?.toFixed(0)} ms`);
  ramp.finish();
  check('finish() lands the target', sameBudgets(ramp.applied, T.high) && !ramp.busy);
  check('hasCut tells a cut from a climb', hasCut(T.high, T.low) && !hasCut(T.low, T.high));
}

console.log('\n[4] The row player migrates panning one quiet star at a time');
{
  const nodes = [];
  const param = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, exponentialRampToValueAtTime() {} });
  const node = kind => { const n = new Proxy({ kind, outs: [], connect(d) { this.outs.push(d); return d; }, disconnect() { this.outs = []; } },
    { get(t, p) { if (p in t || typeof p === 'symbol') return t[p]; t[p] = param(); return t[p]; } }); nodes.push(n); return n; };
  const ctx = new Proxy({ currentTime: 0, sampleRate: 48000, createBuffer: (c, l) => ({ getChannelData: () => new Float32Array(l) }), listener: node('listener') },
    { get(t, p) { if (p in t) return t[p]; if (typeof p === 'string' && p.startsWith('create')) return () => node(p.slice(6)); return undefined; } });
  const player = new SpatialGridRowPlayer(ctx, node('out'), null, null, null, role => getRecipe('classic', role));
  player.setPanningModel('equalpower');
  const quiet = player._makeStar(1), busy = player._makeStar(2), quiet2 = player._makeStar(3);
  busy.currentDeck = { handles: new Set([{}]) };
  for (const s of [quiet, busy, quiet2]) player.stars.set(s.id, s);
  const at = t => { ctx.currentTime = t; player.tick(t, t + 0.25, 0, 0); };
  check('three stars born equal-power', [quiet, busy, quiet2].every(s => s.panner.panningModel === 'equalpower'));
  player.setPanningModel('HRTF');
  check('setPanningModel re-models NONE of them on the spot', player.panningPending() === 3);
  at(0);
  check('the first tick moves one QUIET star', quiet.panner.panningModel === 'HRTF' && busy.panner.panningModel === 'equalpower' && player.panningPending() === 2);
  at(PANNING_MIGRATE_GAP / 2);
  check(`…and nothing more inside ${PANNING_MIGRATE_GAP * 1000} ms`, player.panningPending() === 2);
  at(PANNING_MIGRATE_GAP + 0.01);
  check('the next quiet star goes before the sounding one', quiet2.panner.panningModel === 'HRTF' && busy.panner.panningModel === 'equalpower');
  at(0.3);
  check('a star with a voice alive waits for quiet…', busy.panner.panningModel === 'equalpower');
  at(0.3 + PANNING_MIGRATE_WAIT + 0.01);
  check(`…but not longer than ${PANNING_MIGRATE_WAIT} s (a dense star may never be silent)`, busy.panner.panningModel === 'HRTF' && player.panningPending() === 0);
  const fresh = player._makeStar(4);
  check('a star born after the change starts on the new model', fresh.panner.panningModel === 'HRTF');
}

console.log(`\n${PASS ? '✓✓✓ TIER RAMP PASSES' : '✗ TIER RAMP FAILED'}`);
process.exit(PASS ? 0 : 1);
