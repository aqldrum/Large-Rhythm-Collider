// Behavioural guards for Travel: what the field understands, which connector a route takes (checked against a
// brute-force enumeration of each grid's real rhythms), the rare-grid penultimate stop, the Web worker's ride
// plan for both shapes of route, and the panel itself on a minimal DOM.
import { readFileSync } from 'node:fs';
import { tapLadder, pickTapDestination, TAP_MAX_ONSETS } from '../engine/tap-destination.js';
import { createTapReader } from '../engine/tap-reader.js';
import { ROW_MAX_PLAYBACK_ONSETS } from '../audio/cosmos-grid-audio-core.js';
import { parseDestination, lowestOriginConnector, nearestFamilyGrid, solveTravelRoute, gridHasStar, MAX_TRAVEL_GRID } from '../engine/travel-route.js';
import { divisorsFast, gridResults, REAL_RHYTHM_MAX_RANGE } from '../engine/grid-core.js';
import { hilbertDecode, INDEX_COUNT } from '../engine/hilbert.js';
import { rhythmDoubles, rhythmTriples } from '../engine/mn-core.js';
import { setPlacement, macroCell, macroScale, backboneHash } from '../engine/spine.js';

let pass = true;
const check = (name, ok, detail = '') => { pass = pass && ok; console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`); };
console.log('═══ COSMOS TRAVEL — route assertions ═══');

console.log('\n  The field');
const p = parseDestination;
check('a whole number is a grid', p('2640').kind === 'grid' && p('2,640').ok && p('2640').grid === 2640);
check('a colon makes it a rhythm at once', p('4:').kind === 'rhythm' && !p('4:').ok && !p('4:').message);
check('a rhythm carries its whole grid', p('5:4:3').ok && p('5:4:3').grid === 60 && p('5:4:3').layers.join() === '5,4,3');
check('layers typed in any order', p('3:5:4').key === '5.4.3');
check('a common factor reduces, and says so', p('10:8:6').ok && p('10:8:6').reduced === '5:4:3' && p('10:8:6').grid === 60);
check('a layer inside another is refused', !p('12:6:5').ok && /inside layer 12/.test(p('12:6:5').message), p('12:6:5').message);
check('a layer of 1 is refused (it is inside every layer)', !p('5:1').ok);
check('five layers are refused', !p('11:9:8:7:5').ok);
check('past the range limit is refused', !p('2003:2').ok && /1,000/.test(p('2003:2').message));
check('past the cube is refused', !p('16777216').ok && !p('4111:4099').ok);
check('the last grid is reachable', p(String(MAX_TRAVEL_GRID)).ok && MAX_TRAVEL_GRID === INDEX_COUNT - 1);
check('a prime grid is refused with a neighbour offered', !p('97').ok && gridHasStar(p('97').suggestion), p('97').suggestion);
check('a prime-power grid is refused', !p('1024').ok);
check('letters and decimals are refused', !p('abc').ok && !p('12.5').ok && !p('4:x').ok);
check('empty is quiet', p('  ').kind === 'empty' && !p('').message);

console.log('\n  The connector');
const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; }, lcm = (a, b) => a / gcd(a, b) * b;
function rhythmsOf(grid) {
  const ds = divisorsFast(grid).filter(d => d > 1 && d < grid), out = [];
  const rec = (i, cur, l, g) => {
    if (cur.length >= 2 && l === grid && g === 1) out.push(cur.slice());
    if (cur.length === 4) return;
    for (let j = i; j < ds.length; j++) {
      const d = ds[j];
      if (cur.length && d / cur[0] > REAL_RHYTHM_MAX_RANGE) break;
      if (cur.some(c => d % c === 0)) continue;
      rec(j + 1, [...cur, d], lcm(l, d), gcd(g, d));
    }
  };
  rec(0, [], 1, 0);
  return out;
}
let seed = 11; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
let compared = 0, wrong = [], silent = 0;
for (let t = 0; compared < 1200; t++) {
  const grid = 6 + Math.floor(rnd() * (t % 2 ? 6000 : MAX_TRAVEL_GRID - 8));
  if (!gridHasStar(grid) || divisorsFast(grid).length > 32) continue;
  let best = Infinity;
  for (const layers of rhythmsOf(grid)) for (const motif of [...rhythmDoubles(layers), ...(compared % 10 ? [] : rhythmTriples(layers))]) best = Math.min(best, motif.base);
  const found = lowestOriginConnector(grid);
  if ((found ? found.base : Infinity) !== best) wrong.push(grid);
  if (!found) silent++;
  compared++;
}
check('lowest origin matches every rhythm enumerated', wrong.length === 0, `${compared} grids, ${silent} silent${wrong.length ? `, wrong ${wrong.slice(0, 5)}` : ''}`);
check('the connector key is one the card would make', lowestOriginConnector(2640).key === '3:2' && rhythmDoubles(gridResults(60).kept[0].layers).length > 0);
check('its origin is the LCM and its family holds the grid', (() => { const c = lowestOriginConnector(5005); return c.base === c.values[0] * c.values[1] && 5005 % c.base === 0; })(), lowestOriginConnector(5005).key);

console.log('\n  The route');
const start = 2640, easy = solveTravelRoute(start, 8648640);
check('a common grid rides its own connector all the way', !easy.hop && easy.connector.key === '3:2' && easy.webTarget === 8648640);
check('the start is a strand near the traveller', easy.startGrid % easy.connector.base === 0 &&
  Math.hypot(...hilbertDecode(easy.startGrid).map((v, i) => v - hilbertDecode(start)[i])) <= 8);
const rare = solveTravelRoute(start, 2 * 4001);     // only rhythm is 4001:2 — past the range limit
check('a silent grid still has a route, through a neighbour', rare.hop && rare.rareConnector === null && rare.webTarget !== 8002 && rare.targetGrid === 8002);
const bigPrimes = solveTravelRoute(start, 3989 * 4003);
check('a rare grid (two large primes) hops too', bigPrimes.hop && bigPrimes.rareConnector.key === '4003:3989' && bigPrimes.connector.base < 100,
  `${bigPrimes.connector.key} → ${bigPrimes.webTarget.toLocaleString()} → ${bigPrimes.targetGrid.toLocaleString()}`);
check('the penultimate stop is beside the destination', Math.hypot(...hilbertDecode(bigPrimes.webTarget).map((v, i) => v - hilbertDecode(bigPrimes.targetGrid)[i])) < 2);
check('the penultimate stop really owns the connector', lowestOriginConnector(bigPrimes.webTarget).key === bigPrimes.connector.key);
const beside = solveTravelRoute(3989 * 4003 * 1, 3989 * 4003);
check('a rare grid is direct when its strand is right here', !beside.hop);
let solved = 0, hops = 0, worst = 0;
for (let t = 0; t < 400; t++) {
  const from = 6 + Math.floor(rnd() * (MAX_TRAVEL_GRID - 8)), to = 6 + Math.floor(rnd() * (MAX_TRAVEL_GRID - 8));
  if (!gridHasStar(to)) { solved++; continue; }
  const t0 = performance.now();
  try { const route = solveTravelRoute(from, to); solved++; hops += route.hop; if (route.webTarget % route.connector.base || route.startGrid % route.connector.base) throw new Error('off-family'); } catch { solved -= 1000; }
  worst = Math.max(worst, performance.now() - t0);
}
check('every random trip across the cube finds a route', solved === 400, `${hops} through a penultimate stop, slowest ${worst.toFixed(0)} ms`);
check('nearestFamilyGrid agrees between its two search paths', [8191, 4096, 4095, 97 * 41].every(base => {
  const got = nearestFamilyGrid(123456, base, Infinity), at = hilbertDecode(123456); let best = Infinity;
  for (let g = base; g <= MAX_TRAVEL_GRID; g += base) if (gridHasStar(g)) best = Math.min(best, Math.hypot(...hilbertDecode(g).map((v, i) => v - at[i])));
  return Math.abs(got.distance - best) < 1e-9;
}));

console.log('\n  The ride plan (the real Web worker)');
const replies = new Map();
globalThis.self = { postMessage: m => { if (m.type === 'response') replies.set(m.id, m); } };
await import('../workers/web-render-worker.js');
setPlacement('hilbert');
const ask = message => { self.onmessage({ data: message }); };
const request = (id, message) => { ask({ type: 'request', id, ...message }); return replies.get(id); };
const at = grid => { const c = macroCell(grid), h = backboneHash(grid), s = macroScale(); return c.map((v, i) => v * s + h[i]); };
ask({ type: 'init', canvas: { getContext: () => null }, placement: 'hilbert' });
const solve = request(1, { op: 'solveRoute', fromGrid: start, targetGrid: 8002 });
check('the worker solves routes', solve.result?.hop && solve.result.webTarget === rare.webTarget);
ask({ type: 'upsert', web: { tag: 'mn:3:2', dynamic: true, base: 6, color: '#fff', homeGrid: 6, originGrid: 6 } });
const direct = request(2, { op: 'planReturn', webId: 'mn:3:2', cameraStart: at(start), targetGrid: 8648640, startGrid: easy.startGrid }).result;
check('a direct plan rides the Web to the destination', direct.targetGrid === 8648640 && direct.startGrid === easy.startGrid && direct.routeNodes > 2, `${direct.routeNodes} nodes, ${direct.duration.toFixed(0)} s`);
const viaWeb = solveTravelRoute(start, 6065804), hop = request(3, { op: 'planReturn', webId: `mn:${viaWeb.connector.key}`, cameraStart: at(start), targetGrid: viaWeb.webTarget, startGrid: viaWeb.startGrid, finalGrid: viaWeb.targetGrid }).result;
check('a hop plan ends at the rare grid itself', hop.targetGrid === 6065804 && Math.hypot(...hop.homePoint.map((v, i) => v - at(6065804)[i])) < 1e-6);
const passes = Math.min(...hop.path.points.map(point => Math.hypot(...point.map((v, i) => v - at(viaWeb.webTarget)[i]))));
check('…and flies through the penultimate stop', passes < 1e-6, `${viaWeb.webTarget.toLocaleString()} then ${viaWeb.targetGrid.toLocaleString()}`);
ask({ type: 'upsert', web: { tag: 'mn:1009:1000', dynamic: true, base: 1009000, color: '#fff', homeGrid: 1009000, originGrid: 1009000 } });
const sparse = request(4, { op: 'planReturn', webId: 'mn:1009:1000', cameraStart: at(start), targetGrid: 1009000, fromGrid: start });
check('a Web with no strand loaded can still be ridden', sparse.result?.targetGrid === 1009000, sparse.error || '');
check('an off-family destination is still refused', !!request(5, { op: 'planReturn', webId: 'mn:3:2', cameraStart: at(start), targetGrid: 8002, startGrid: 6 }).error);
check('a Web that was cleared mid-plan is refused', !!request(6, { op: 'planReturn', webId: 'mn:gone', cameraStart: at(start), targetGrid: 6 }).error);

// The ride is the planner's result plus flight-view's own fields. A field that reuses a planner name overwrites it:
// `arrival` did once, so every ride threw on its last frame and never handed the controls back.
const flight = readFileSync(new URL('../flight-view.js', import.meta.url), 'utf8');
const rideFields = /returnRide = \{ \.\.\.result, ([^}]*)\}/.exec(flight)[1].split(',').map(part => part.split(':')[0].trim());
const clash = rideFields.filter(name => name in direct);
check('the ride keeps every field the planner gave it', rideFields.length > 4 && clash.length === 0, clash.join(',') || rideFields.join(','));
check('the planner gives the stopping point as a position', [direct, hop].every(plan => plan.arrival.length === 3 && plan.arrival.every(Number.isFinite)));

console.log('\n  Tapped destinations');
const reads = [['5:4:3', [2.5 / 5, 2.5 / 4, 2.5 / 3].map((t, i) => t * (1 + [.0004, -.0003, .0005][i]))], ['two loose periods', [0.237, 0.611]],
  ['four loose gaps', [0.181, 0.263, 0.347, 0.529]], ['wide apart', [0.09, 2.3]]];
for (const [name, periods] of reads) {
  const t0 = performance.now(), ladder = tapLadder(periods), ms = performance.now() - t0;
  check(`${name}: every rung is a rhythm the field accepts`, ladder.length > 100 && ladder.every(r => { const d = p(r.layers.join(':')); return d.ok && !d.reduced && d.grid === r.grid; }), `${ladder.length} rungs, ${ms.toFixed(0)} ms`);
  check(`${name}: every rung can be played on its card`, ladder.every(r => r.layers.reduce((a, b) => a + b, 0) <= TAP_MAX_ONSETS) && TAP_MAX_ONSETS === ROW_MAX_PLAYBACK_ONSETS);
  check(`${name}: every rung keeps all the tapped layers`, ladder.every(r => r.layers.length === periods.length));
  const far = [0.3, 0.5, 0.7, 0.9].map(f => [f, pickTapDestination(ladder, f)]);
  check(`${name}: fineness sets how far out`, far.every(([f, r]) => Math.abs(r.cells - f * 256) <= (name === 'wide apart' ? 45 : 16)) && far.every(([, r], i) => !i || r.grid > far[i - 1][1].grid),
    far.map(([, r]) => `${r.layers.join(':')} (${r.grid.toLocaleString()})`).join('  '));
  check(`${name}: …and the fit stays within 1%`, far.every(([, r]) => r.error < 0.01), far.map(([, r]) => `${(r.error * 100).toFixed(2)}%`).join(' '));
}
check('the near end reads a clean 5:4:3 as 5:4:3', pickTapDestination(tapLadder(reads[0][1]), 0).layers.join(':') === '5:4:3');
check('one period is no destination', tapLadder([0.5]).length === 0 && tapLadder([0.5, 0.5]).length === 0 && pickTapDestination([], 0.5) === null);
check('a ratio past the range limit is no destination', tapLadder([0.001, 2]).length === 0);

const tapReplies = new Map();
globalThis.self = { postMessage: m => tapReplies.set(m.id, m) };
await import('../workers/tap-worker.js');
const askTap = async message => { await self.onmessage({ data: message }); return tapReplies.get(message.id); };
check('the tap worker says it is ready', (await askTap({ id: 1, op: 'ready' })).result === true);
{
  const take = []; for (const l of [5, 4, 3]) for (let k = 0; k < l * 4; k++) take.push(k * 2500 / l);
  const read = await askTap({ id: 2, op: 'read', taps: [...new Set(take)].sort((a, b) => a - b) });
  check('a tapped 5:4:3 comes back as a ladder holding 5:4:3', read.result?.some(r => r.layers.join(':') === '5:4:3'), read.error || `${read.result?.length} rungs`);
}
const sent = []; let fakeWorker = null;
const reader = createTapReader(() => (fakeWorker = { postMessage: m => sent.push(m) }));
const askedTwice = [reader.ready(), reader.ready()];
check('readiness is asked once', sent.length === 1);
fakeWorker.onerror({ preventDefault() {}, message: 'no module' });
check('a worker that cannot start means no pad', (await askedTwice[0]) === false && (await askedTwice[1]) === false);

console.log('\n  The panel');
class Node {
  constructor(tag) { Object.assign(this, { tag, children: [], listeners: {}, dataset: {}, attrs: {}, value: '', disabled: false, className: '', own: '', classes: new Set() });
    this.style = { setProperty() {} };
    this.classList = { add: c => this.classes.add(c), remove: c => this.classes.delete(c), contains: c => this.classes.has(c), toggle: (c, on) => (on ? this.classes.add(c) : this.classes.delete(c)) }; }
  set textContent(t) { this.children = []; this.own = String(t); }
  get textContent() { return this.own + this.children.map(c => typeof c === 'string' ? c : c.textContent).join(''); }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.own = ''; this.children = items; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  fire(type, extra = {}) { for (const fn of this.listeners[type] || []) fn({ preventDefault() {}, stopPropagation() {}, ...extra }); }
  focus() { Node.active = this; } blur() { if (Node.active === this) Node.active = null; } select() {}
  all(test, out = []) { for (const c of this.children) if (c instanceof Node) { if (test(c)) out.push(c); c.all(test, out); } return out; }
  querySelector(sel) { const id = /data-status="(.*)"/.exec(sel)[1]; return this.all(n => n.dataset.status === id)[0] || null; }
}
globalThis.document = { createElement: tag => new Node(tag) };
globalThis.CSS = { escape: s => s };
const { createTravelPanel, routeSummary } = await import('../ui/travel-panel.js');
const button = new Node('button'), panelEl = new Node('div'), calls = [];
let webs = [], failWith = null, failCode = null;
const takes = [], tapPeriods = [0.237, 0.611];
const panel = createTravelPanel({ button, panel: panelEl, hooks: {
  webs: () => webs, reaches: (id, grid) => grid % 6 === 0, preview: grid => Promise.resolve(solveTravelRoute(start, grid)),
  travel: (d, id) => { calls.push(['travel', d.grid, id]); return failWith ? Promise.reject(Object.assign(new Error(failWith), { code: failCode })) : Promise.resolve(); },
  ride: (id, stop) => calls.push(['ride', id, stop]), toggle: id => calls.push(['toggle', id]), remove: id => calls.push(['remove', id]), cancel: () => calls.push(['cancel']),
  tap: { ready: () => Promise.resolve(true), read: taps => { takes.push(taps); return Promise.resolve(tapLadder(tapPeriods)); } },
  onOpenChange: open => calls.push(['open', open]) } });
const input = panelEl.all(n => n.tag === 'input')[0], form = panelEl.all(n => n.tag === 'form')[0], go = panelEl.all(n => n.className === 'travel-go')[0];
const kind = () => panelEl.all(n => n.className === 'travel-kind')[0].textContent, noteText = () => panelEl.all(n => n.className === 'travel-note')[0].textContent;
const type = text => { input.value = text; input.fire('input'); };
button.fire('click');
check('the pin opens it with the field focused', panel.open && panelEl.classes.has('open') && Node.active === input && button.attrs['aria-expanded'] === 'true');
const fold = panelEl.all(n => n.className === 'help-h travel-fold')[0], websHost = panelEl.all(n => n.className === 'travel-webs')[0];
check('Webs are folded by default', websHost.hidden === true && fold.attrs['aria-expanded'] === 'false' && fold.textContent === 'Webs');
fold.fire('click');
check('the fold opens them, and no Webs on reads as such', websHost.hidden === false && fold.attrs['aria-expanded'] === 'true' && /None on/.test(panelEl.textContent));
type('60'); check('typing a number reads Grid', kind() === 'Grid' && !go.disabled);
type('5:'); check('a colon flips it to Rhythm, not ready yet', kind() === 'Rhythm' && go.disabled);
type('5:4:3'); check('a full rhythm shows its grid', kind() === 'Rhythm · grid 60' && !go.disabled);
await new Promise(r => setTimeout(r, 260));
check('the route previews under the field', /^Route: 3:2 Web/.test(noteText()) || /Route: /.test(noteText()), noteText());
type('97'); const suggest = panelEl.all(n => n.className === 'travel-link')[0];
check('an empty grid offers a neighbour', go.disabled && !!suggest, suggest?.textContent);
suggest.fire('click'); check('…and taking it fills the field', gridHasStar(+input.value) && !go.disabled);
webs = [{ id: 'mn:3:2', slot: 0, label: '3:2', color: '#f0f', visible: true, riding: false, homeGrid: 2640, originGrid: 6, apexGrid: 16777212, status: '' }];
type('60');
const stops = () => panelEl.all(n => n.className.startsWith('travel-stop'));
check('the header counts them', fold.textContent === 'Webs · 1');
check('an active Web lists its three stops, and the typed grid when it passes there', stops().length === 4 && /Ride this Web to 60/.test(stops()[3].textContent), stops().map(s => s.textContent).join(' | '));
const before = stops()[0]; panel.refresh(); check('an unchanged list is not rebuilt', stops()[0] === before);
stops()[2].fire('click'); check('a stop rides that Web', calls.some(c => c[0] === 'ride' && c[1] === 'mn:3:2' && c[2] === 'apex'));
stops()[3].fire('click'); await Promise.resolve(); check('riding a Web to the typed grid names the Web', calls.some(c => c[0] === 'travel' && c[1] === 60 && c[2] === 'mn:3:2'));
await new Promise(r => setTimeout(r)); check('a started trip closes the panel', !panel.open);
fold.fire('click'); button.fire('click'); failWith = 'All ten Webs are on.'; failCode = 'webs-full'; type('60'); form.fire('submit'); await new Promise(r => setTimeout(r));
check('a failed trip stays open and says why', panel.open && /All ten/.test(noteText()) && !go.disabled);
check('…and unfolds the Webs when one has to be cleared', websHost.hidden === false);
webs = [{ ...webs[0], riding: true, status: '40% there' }]; panel.refresh();
check('a riding Web offers only Cancel', stops().length === 1 && stops()[0].textContent === 'Cancel travel' && /40% there/.test(panelEl.textContent));
input.fire('keydown', { key: 'Escape' }); check('Esc in the field closes the panel', !panel.open);
const pad = panelEl.all(n => n.className === 'travel-pad')[0], fine = panelEl.all(n => n.className === 'travel-fine-slider')[0], tapSection = panelEl.all(n => n.className === 'help-sec travel-tap')[0];
button.fire('click'); await new Promise(r => setTimeout(r));
check('the pad shows once the interpreter answers', tapSection.hidden === false);
input.value = ''; for (let i = 0; i < 3; i++) pad.fire('pointerdown', { timeStamp: i * 300 });
await new Promise(r => setTimeout(r, 1300));
check('three taps ask for more', takes.length === 0 && /TAP MORE/.test(pad.textContent));
for (let i = 0; i < 9; i++) pad.fire('pointerdown', { timeStamp: 5000 + i * 300 });
check('the take draws as it is played', pad.all(n => n.tag === 'i').length === 9);
await new Promise(r => setTimeout(r, 1300));
check('a take becomes a rhythm in the field, ready to go', takes.length === 1 && takes[0].length === 9 && p(input.value).ok && !go.disabled && /^Rhythm/.test(kind()), input.value);
const firstGrid = p(input.value).grid; fine.value = '0.2'; fine.fire('input');
check('fineness moves the same take nearer', p(input.value).grid < firstGrid, `${firstGrid.toLocaleString()} → ${p(input.value).grid.toLocaleString()}`);
type('60'); fine.value = '0.9'; fine.fire('input');
check('typing takes over from the taps', input.value === '60');
for (let i = 0; i < 9; i++) pad.fire('pointerdown', { timeStamp: i * 300 });
panel.setOpen(false); await new Promise(r => setTimeout(r, 1300));
check('closing the panel drops an unfinished take', takes.length === 1);
check('the rare-grid summary names the last stop', /then straight on/.test(routeSummary(bigPrimes)) && /silent/.test(routeSummary(rare)));

if (!pass) process.exit(1);
console.log('\nAll Travel assertions passed.');
