// assert-root-key.mjs — the hidden R key: change the sky root immediately.
import { readFileSync } from 'node:fs';
import { decideForcedRoot, normalizeRootLadder, rootIdentity, pushRecentRoot } from '../audio/sky-modulation.js';
import { rootPolicyStableKey } from '../audio/harmony-policy.js';
import { forceRootChange, proposeRoot, currentSkyRoot, currentHarmonyPolicy, setRootPolicyContext, setHarmonyHold,
  setHarmonySource, debugSkyState } from '../audio/cosmos-audio.js';

let PASS = true;
const check = (label, ok, detail = '') => { if (!ok) PASS = false; console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`); };
console.log('═══ COSMOS ROOT KEY — assertions ═══');

const per = v => new Array(12).fill(v);
const ladder = [['1/1', 0, 0.9], ['3/2', 701.955, 0.88], ['5/4', 386.314, 0.86], ['4/3', 498.045, 0.5]]
  .map(([fraction, cents, score]) => ({ fraction, cents, score, perDegree: per(score) }));
const incumbent = { fraction: '1/1', cents: 0, score: 0.9, perDegree: per(0.9) };

console.log('\n  The pure decision');
const norm = normalizeRootLadder(ladder, incumbent);
const first = decideForcedRoot(norm);
check('it moves, off the incumbent, with no trigger due', first?.winner && first.winner.fraction !== '1/1' && first.trigger.reason === 'manual');
check('it stays in the top band while that has somewhere new', ['3/2', '5/4'].includes(first.winner.fraction));
check('recent roots are avoided while there is an alternative',
  decideForcedRoot(norm, { recentRoots: [first.winner] }).winner.fraction !== first.winner.fraction);
check('with the whole band recent it revisits rather than doing nothing',
  ['3/2', '5/4'].includes(decideForcedRoot(norm, { recentRoots: [ladder[1], ladder[2]] })?.winner.fraction));
check('a lone outlier below the band is still reachable',
  decideForcedRoot(normalizeRootLadder([ladder[0], ladder[3]], incumbent))?.winner.fraction === '4/3');
check('nowhere to go → null', decideForcedRoot(normalizeRootLadder([ladder[0]], incumbent)) === null &&
  decideForcedRoot(normalizeRootLadder([], incumbent)) === null);

console.log('\n  The live engine');
check('no ladder solved yet → refuses, root untouched', forceRootChange() === null && currentSkyRoot().fraction === '1/1');
const policyKey = rootPolicyStableKey(currentHarmonyPolicy());
proposeRoot({ ladder, incumbent, proposalEpoch: 1, policyKey });
setRootPolicyContext({ settled: false, geographyEpoch: 7 });   // camera moving, epoch stale
setHarmonyHold(true);
const key0 = currentSkyRoot().rootKey, d1 = forceRootChange(), r1 = currentSkyRoot();
check('changes at once: unsettled, stale epoch and HOLD do not block the press',
  d1?.changed === true && d1.reason === 'manual' && rootIdentity(r1) !== rootIdentity({ cents: 0 }) && r1.rootKey !== key0);
check('the root key moved, so rows re-select and recompile', d1.to.fraction === r1.fraction);
let moved = true, prev = r1;
for (let i = 0; i < 8; i++) { const d = forceRootChange(), r = currentSkyRoot(); moved &&= !!d && rootIdentity(r) !== rootIdentity(prev); prev = r; }
check('every further press moves too', moved);
check('the debug overlay reports the manual change', debugSkyState().rootPolicy.lastDecision.reason === 'manual');
setHarmonyHold(false);
setHarmonySource('scale');
const held = currentSkyRoot();
check('a ladder solved under another harmony frame is refused', forceRootChange() === null && currentSkyRoot().rootKey === held.rootKey);
setHarmonySource('chord-walk');
check('recents push is the policy one (limit 3)', pushRecentRoot([ladder[1], ladder[2], ladder[3]], ladder[0]).length === 3);

console.log('\n  Flight wiring');
const flight = readFileSync(new URL('../flight-view.js', import.meta.url), 'utf8');
const audio = readFileSync(new URL('../audio/cosmos-audio.js', import.meta.url), 'utf8');
check('R fires once per press, and leaves Cmd/Ctrl+R to the browser',
  flight.includes("if (firstPress && k === 'r' && !e.metaKey && !e.ctrlKey && !e.altKey) forceRootChange();"));
check('inert while a composition holds the transport',
  /export function forceRootChange\(\) \{\s+if \(flightHold\) return null;/.test(audio));
console.log(PASS ? '\nALL PASS' : '\nFAILURES');
process.exit(PASS ? 0 : 1);
