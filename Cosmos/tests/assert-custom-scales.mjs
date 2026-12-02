// assert-custom-scales.mjs — the SCALE pencil's custom scales (audio/custom-scales.js, ui/scale-notepad.js): what the
// notepad reads, the implied octave, storage across sessions, and that a saved scale reaches the solver exactly like
// a targeted preset (windows, bed pins, root-policy key, readout).
import {
  parsePitchToken, parseScaleText, foldRatio, customBedTargets, customScalePolicy, createCustomScaleStore,
  loadCustomScales, CUSTOM_SCALES_KEY, defaultCustomName,
} from '../audio/custom-scales.js';
import {
  scalePolicyFor, normalizeHarmonyPolicy, matchHarmonyTarget, rootPolicyStableKey, ratioToCentsExact,
  customScaleRevision, SCALE_POLICIES,
} from '../audio/harmony-policy.js';
import { clampParam, RAIL_PARAMS, RailParams } from '../ui/rail-params.js';
import { lineReadout, notepadSummary } from '../ui/scale-notepad.js';
import { setHarmonySource, setHarmonyScale, currentSkyChord, currentWalkPolicy, refreshHarmonyScale } from '../audio/cosmos-audio.js';

let PASS = true;
const check = (label, ok, detail = '') => { if (!ok) PASS = false; console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`); };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const memoryStorage = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), map: m }; };

console.log('reading a pitch');
check('5/4 is a ratio at 386.3¢', near(parsePitchToken('5/4').cents, ratioToCentsExact('5/4')) && parsePitchToken('5/4').ratio === '5/4');
check('3:2 reads as 3/2', parsePitchToken('3:2').ratio === '3/2');
check('a bare whole number is cents, not a harmonic: 700 → 700¢, 50/100/200 stay three notes',
  near(parsePitchToken('700').cents, 700) && parsePitchToken('700').kind === 'cents' && !parsePitchToken('700').ratio &&
  parseScaleText('50\n100\n200').pitches.length === 4);
check('a harmonic is typed as a ratio: 3/1 → 3/2, 7/1 → 7/4', parsePitchToken('3/1').ratio === '3/2' && parsePitchToken('7/1').ratio === '7/4');
check('a decimal point means cents: 386.3', near(parsePitchToken('386.3').cents, 386.3) && parsePitchToken('386.3').kind === 'cents');
check('a c or ¢ suffix means cents: 700c, 700¢, 700 cents', ['700c', '700¢', '700 cents', '700.0'].every(t => near(parsePitchToken(t).cents, 700)));
check('4\\13 is four steps of 13-EDO', near(parsePitchToken('4\\13').cents, 4 * 1200 / 13));
check('negative cents fold up: -100.0 → 1100', near(parsePitchToken('-100.0').cents, 1100));
check('ratios below 1/1 fold up: 2/3 → 4/3', parsePitchToken('2/3').ratio === '4/3');
check('nonsense and zero ratios are errors', ['abc', '0/4', '5/0', '3/2/1', '700cc'].every(t => parsePitchToken(t).error));
check('0 is the root (= 1/1)', parsePitchToken('0').cents === 0);
check('foldRatio reduces and folds exactly: 10/4 → 5/4, 9/16 → 9/8, 2/1 → 1/1, 1/1 → 1/1',
  foldRatio(10, 4) === '5/4' && foldRatio(9, 16) === '9/8' && foldRatio(2, 1) === '1/1' && foldRatio(1, 1) === '1/1');

console.log('the octave is implied');
const sw = parseScaleText('9/8\n5/4\n4/3\n3/2\n5/3\n15/8\n2/1');
check('1/1 is always first, and a typed 2/1 adds nothing', sw.pitches.length === 7 && sw.pitches[0].cents === 0 && sw.pitches[0].ratio === '1/1');
check('the typed 2/1 is marked as the octave, not an error', sw.lines[6].notes[0].octave && !sw.errors.length);
check('1200.0 is the octave too', parseScaleText('1200.0').pitches.length === 1);
check('an empty pad is the root alone', parseScaleText('').pitches.length === 1 && !parseScaleText('').errors.length);
check('pitches come out ascending regardless of typing order',
  parseScaleText('3/2\n9/8\n5/4').pitches.map(p => p.ratio).join(' ') === '1/1 9/8 5/4 3/2');
const dup = parseScaleText('3/2\n6/4\n3/1');
check('the same pitch class typed three ways is one note, the repeats marked', dup.pitches.length === 2 && dup.lines[1].notes[0].duplicate && dup.lines[2].notes[0].duplicate);
check('comments (! and #) and commas', parseScaleText('! a scale\n5/4, 3/2 # the triad\n7/4 ! seventh').pitches.length === 4);
const bad = parseScaleText('5/4\nfoo\n3/2');
check('an unreadable line is reported by line number, the rest still read', bad.errors.length === 1 && bad.errors[0].line === 2 && bad.pitches.length === 3);

console.log('bed triad');
const bedOf = text => customBedTargets(parseScaleText(text).pitches.map(p => p.cents));
check('just major voices 1/1 5/4 3/2', bedOf('9/8 5/4 4/3 3/2 5/3 15/8').map(c => c.toFixed(1)).join(',') === '0.0,386.3,702.0');
check('three notes or fewer are voiced whole', bedOf('7/4 3/2').length === 3 && bedOf('').length === 1);
const bp = bedOf('27/25 25/21 9/7 7/5 75/49 5/3 9/5 49/25');   // Bohlen-Pierce folded into the octave — no 5/4, no 3/2
check('a scale with no 5/4 or 3/2 still gets three pins in distinct pool slots',
  bp.length === 3 && new Set(bp.map(c => Math.round(c / 100) % 12)).size === 3);

console.log('policy');
const p13 = customScalePolicy({ id: 'custom-1', name: '', text: Array.from({ length: 12 }, (_, i) => `${i + 1}\\13`).join('\n') });
check('unnamed: label is CUSTOM SCALE 1', p13.label === 'CUSTOM SCALE 1' && defaultCustomName('custom-7') === 'Custom Scale 7');
check('13-EDO keeps the global 15¢ / 35¢ windows (step 92¢)', near(p13.toleranceCents, 15) && near(p13.leadWindowCents, 35));
const dense = customScalePolicy({ id: 'custom-2', name: 'shrutis-ish', text: '25/24 21/20 16/15 10/9 9/8' });
check('a dense scale narrows its windows to ⅓ / ½ of the smallest step', dense.toleranceCents < 15 && near(dense.toleranceCents * 3, 1200 * Math.log2((21 / 20) / (25 / 24))));
check('named scales read in capitals like the presets', dense.label === 'SHRUTIS-ISH');
check('all-ratio scales carry their ratios; a cents note drops them', dense.ratios?.[0] === '1/1' && customScalePolicy({ id: 'custom-3', text: '5/4 700c' }).ratios === null);

console.log('storage');
const storage = memoryStorage();
const store = createCustomScaleStore({ storage });
const rev0 = customScaleRevision();
const a = store.save({ name: '', text: '7/4\n11/8\n3/2' });
check('the first save is custom-1, registered and stored', a.id === 'custom-1' && scalePolicyFor('custom-1')?.targets.length === 4 && storage.map.has(CUSTOM_SCALES_KEY));
check('every save moves the revision', customScaleRevision() > rev0);
const b = store.save({ name: 'Septimal', text: '8/7 7/6 3/2 7/4' });
check('the next is custom-2 with its name', b.id === 'custom-2' && scalePolicyFor('custom-2').label === 'SEPTIMAL');
store.save({ id: 'custom-1', name: 'Harmonics', text: '7/4 11/8 3/2 13/8' });
check('saving under an id replaces it in place', store.list().length === 2 && scalePolicyFor('custom-1').targets.length === 5 && scalePolicyFor('custom-1').label === 'HARMONICS');
const reloaded = createCustomScaleStore({ storage });
check('a new session reads them back, text exactly as typed', reloaded.list().map(r => r.id).join(',') === 'custom-1,custom-2' && reloaded.get('custom-1').text === '7/4 11/8 3/2 13/8');
reloaded.remove('custom-1');
check('delete unregisters it; the next new id does not reuse a live number', !scalePolicyFor('custom-1') && reloaded.nextId() === 'custom-3');
check('a corrupt blob loads as nothing', loadCustomScales(memoryStorage({ [CUSTOM_SCALES_KEY]: '{oops' })).length === 0);
check('a custom id never shadows a preset', !!SCALE_POLICIES['just-major'] && scalePolicyFor('just-major') === SCALE_POLICIES['just-major']);

console.log('rail choice');
check('a custom id is a legal stored SCALE; junk is not', clampParam(RAIL_PARAMS.scale, 'custom-4') === 'custom-4' && clampParam(RAIL_PARAMS.scale, 'custom-x') === 'diatonic-major');
const railStorage = memoryStorage();
new RailParams({ storage: railStorage }).set('scale', 'custom-2');
check('the rail remembers a custom choice across sessions', new RailParams({ storage: railStorage }).get('scale') === 'custom-2');

console.log('solver path');
const policy = normalizeHarmonyPolicy({ source: 'scale', scaleId: 'custom-2' });
check('the policy is the custom scale, targeted (bed pins + lead window)', policy.scaleId === 'custom-2' && policy.bedTargets?.length === 3 && policy.leadWindowCents > 0);
check('it catches 7/6 dead on and rejects 6/5', near(matchHarmonyTarget(ratioToCentsExact('7/6'), 0, policy).deviationCents, 0, 1e-5) &&
  !matchHarmonyTarget(ratioToCentsExact('6/5'), 0, policy).selected);
const keyBefore = rootPolicyStableKey(policy);
reloaded.save({ id: 'custom-2', name: 'Septimal', text: '8/7 7/6 3/2 7/4 21/16' });
check('editing the notes changes the root-policy key, so the root re-solves', rootPolicyStableKey(normalizeHarmonyPolicy({ source: 'scale', scaleId: 'custom-2' })) !== keyBefore);
check('a preset root key is unchanged by the custom suffix', rootPolicyStableKey(normalizeHarmonyPolicy({ source: 'scale', scaleId: 'just-major' })) === 'rootpolicy:scale|just-major');

setHarmonySource('scale');
check('the engine accepts a custom scale id', setHarmonyScale('custom-2') === 'custom-2');
check('the readout names it and carries its ratios', currentSkyChord().symbol === 'SEPTIMAL' && currentSkyChord().ratios.includes('21/16'));
const before = currentWalkPolicy();
reloaded.save({ id: 'custom-2', name: 'Septimal', text: '8/7 7/6 3/2 7/4' });
check('an edit under the same id reaches the cached walk policy', currentWalkPolicy() !== before && currentWalkPolicy().targets.length === 5);
reloaded.remove('custom-2');
check('deleting the selected scale falls back to the default', refreshHarmonyScale() === 'diatonic-major' && currentSkyChord().symbol === 'DIATONIC MAJOR');
check('an unknown custom id is refused by the engine', setHarmonyScale('custom-99') === 'diatonic-major');
setHarmonySource('chord-walk');

console.log('notepad readouts');
const lines = parseScaleText('3/1\n2/1\nfoo\n5/4 3/2\n6/4').lines;
check('a harmonic ratio reads its pitch class and its folded ratio', lineReadout(lines[0]).text === '702.0¢' && /3\/2/.test(lineReadout(lines[0]).title));
check('a typed octave reads = 1/1, dimmed', lineReadout(lines[1]).text === '= 1/1' && lineReadout(lines[1]).dim);
check('a bad line reads ✗ with the reason', lineReadout(lines[2]).error && /foo/.test(lineReadout(lines[2]).title));
check('two notes on a line read as a count', lineReadout(lines[3]).text === '2 notes');
check('a repeat reads as one', lineReadout(lines[4]).text === 'repeat');
check('summary: notes per octave and the catch window', notepadSummary(parseScaleText('5/4\n3/2'), 'custom-9').text === '3 notes per octave · catches within ±15¢');
check('summary: the first error by line', /^Line 2: /.test(notepadSummary(parseScaleText('5/4\nfoo'), 'custom-9').text));

console.log(PASS ? '\nPASS assert-custom-scales' : '\nFAIL assert-custom-scales');
process.exit(PASS ? 0 : 1);
