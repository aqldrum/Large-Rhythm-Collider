// travel-route.js — the Travel panel's brain: what a typed destination means, and which connector rides there.
// Pure, no DOM and no placement state. The Web worker calls solveTravelRoute (so the search never touches the
// flight loop); the panel calls parseDestination as you type.
//
// THE RULE (Avery, 2026-12-01): mine the destination GRID's connectors (nested ratios of its rhythms) and take
// the one with the lowest ORIGIN grid. Low origins are the naturally common ones, so a strand of it is most
// likely already near the traveller. When the destination's best connector has no strand near the traveller
// (a rare grid — large prime factors), ride a more common connector to a grid beside the destination instead:
// that grid becomes the penultimate stop, and the last hop is direct.
//
// The lowest origin is always a Root Double: a triple's base LCM is a multiple of each of its pairs' bases, so
// no triple can undercut the pairs inside it. That is why only pairs are searched.
import { divisorsFast, directFactorRedundant, REAL_RHYTHM_MAX_RANGE } from './grid-core.js';
import { hilbertDecode, hilbertEncode, SIDE, INDEX_COUNT } from './hilbert.js';
import { gcd, arrGcd } from './mn-core.js';

export const MAX_TRAVEL_GRID = INDEX_COUNT - 1;
export const TRAVEL_NEAR_CELLS = 8;   // a strand "near" the traveller is within one route hop (WEB_ROUTE_HOP_CELLS)
const HOP_MAX_RADIUS = 6;             // how far around a rare destination to look for a common neighbour (cells)

const product = values => values.reduce((m, v) => m * v, 1);
// lcm that gives up (Infinity) once it passes the cube, so a huge typed rhythm can't overflow.
const boundedLcm = values => values.reduce((m, v) => { const next = m / gcd(m, v) * v; return next > MAX_TRAVEL_GRID ? Infinity : next; }, 1);

function primeFactors(n) {
  const out = [];
  for (let p = 2; p * p <= n; p++) { if (n % p) continue; let power = 1; while (n % p === 0) { n /= p; power *= p; } out.push({ p, power }); }
  if (n > 1) out.push({ p: n, power: n });
  return out;
}

// A grid holds polyrhythms only if it has two different prime factors — the same test that decides whether
// Cosmos puts a star there (flight-view isValid).
export const gridHasStar = grid => Number.isInteger(grid) && grid >= 6 && grid <= MAX_TRAVEL_GRID && primeFactors(grid).length >= 2;

// The nearest star grid to one that has none, counting along the line of grids (a tie goes to the lower grid).
export function nearestStarGrid(grid) {
  const g = Math.max(6, Math.min(MAX_TRAVEL_GRID, Math.round(grid)));
  for (let d = 0; d <= MAX_TRAVEL_GRID; d++) {
    if (gridHasStar(g - d)) return g - d;
    if (gridHasStar(g + d)) return g + d;
  }
  return 6;
}

// What the field holds. A colon means a rhythm; without one it is a grid.
//   { kind: 'empty' | 'grid' | 'rhythm', ok, grid, layers?, key?, message?, suggestion? }
// `grid` is the rhythm's whole grid (its layers' LCM), so one solver serves both.
export function parseDestination(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return { kind: 'empty', ok: false };
  if (!raw.includes(':')) {
    const digits = raw.replace(/[,_\s]/g, '');
    if (!/^\d+$/.test(digits)) return { kind: 'grid', ok: false, message: 'Type a whole number for a grid, or a:b:c:d for a rhythm.' };
    const grid = Number(digits);
    if (grid > MAX_TRAVEL_GRID) return { kind: 'grid', ok: false, message: `The highest grid is ${MAX_TRAVEL_GRID.toLocaleString()}.` };
    if (!gridHasStar(grid)) {
      const suggestion = nearestStarGrid(grid);
      return { kind: 'grid', ok: false, grid, suggestion, message: `Grid ${grid.toLocaleString()} holds no rhythms: it needs two different prime factors.` };
    }
    return { kind: 'grid', ok: true, grid };
  }
  const parts = raw.replace(/[,_\s]/g, '').split(':');
  const bad = message => ({ kind: 'rhythm', ok: false, message });
  if (parts.some(part => part && !/^\d+$/.test(part))) return bad('A rhythm is whole numbers with colons between them.');
  if (parts.some(part => !part)) return { kind: 'rhythm', ok: false, partial: true };   // still typing: "4:" or "4:3:"
  if (parts.length > 4) return bad('A rhythm has two, three or four layers.');
  const typed = parts.map(Number);
  if (typed.some(v => !Number.isSafeInteger(v) || v < 1)) return bad('Each layer must be a whole number above zero.');
  const common = arrGcd(typed), layers = typed.map(v => v / common).sort((a, b) => b - a);
  const reduced = common > 1 ? layers.join(':') : null;
  const also = reduced ? ` (reduces to ${reduced})` : '';
  if (new Set(layers).size !== layers.length) return bad(`Two layers are the same${also}.`);
  if (directFactorRedundant(layers)) {
    const big = layers.find(a => layers.some(b => b !== a && a % b === 0)), small = layers.find(b => b !== big && big % b === 0);
    return bad(`Layer ${small} is already inside layer ${big}${also}, so this isn't a separate rhythm in Cosmos.`);
  }
  const range = layers[0] / layers[layers.length - 1];
  if (range > REAL_RHYTHM_MAX_RANGE) return bad(`The fastest layer is more than ${REAL_RHYTHM_MAX_RANGE.toLocaleString()} times the slowest, so Cosmos leaves this rhythm out.`);
  const grid = boundedLcm(layers);
  if (!(grid <= MAX_TRAVEL_GRID)) return bad(`This rhythm's grid is above ${MAX_TRAVEL_GRID.toLocaleString()}, outside Cosmos.`);
  return { kind: 'rhythm', ok: true, grid, layers, key: layers.join('.'), reduced };
}

// Does some rhythm of `grid` really hold the pair a:b? Builds s·a : s·b plus at most two more layers and asks
// for a rhythm Cosmos would show (LCM = grid, gcd 1, no layer inside another, within the range cap).
function hostsPair(grid, a, b, divisors) {
  for (const s of divisors) {
    const x = a * s, y = b * s;
    if (grid % x || grid % y || x >= grid) continue;
    const pairGcd = s, pairLcm = s * a * b;
    if (pairGcd === 1 && pairLcm === grid) return true;
    const lo = Math.min(x, y), hi = Math.max(x, y);
    const extras = divisors.filter(d => d >= 2 && d < grid && hi / d <= REAL_RHYTHM_MAX_RANGE && d / lo <= REAL_RHYTHM_MAX_RANGE &&
      !directFactorRedundant([x, y, d]) && d !== x && d !== y);
    for (const d of extras) if (gcd(pairGcd, d) === 1 && boundedLcm([pairLcm, d]) === grid) return true;
    for (let i = 0; i < extras.length; i++) {
      const d = extras[i], g1 = gcd(pairGcd, d), l1 = boundedLcm([pairLcm, d]);
      for (let j = i + 1; j < extras.length; j++) {
        const e = extras[j];
        if (gcd(g1, e) !== 1 || boundedLcm([l1, e]) !== grid || e % d === 0 || d % e === 0) continue;
        if (Math.max(hi, d, e) / Math.min(lo, d, e) <= REAL_RHYTHM_MAX_RANGE) return true;
      }
    }
  }
  return false;
}

// The lowest-origin connector of a grid, as the Web the card would make: { key: '3:2', values, base } or null
// when the grid shows no rhythm at all (every candidate is past the range cap).
export function lowestOriginConnector(grid) {
  if (!gridHasStar(grid)) return null;
  const divisors = divisorsFast(grid);
  for (const base of divisors) {
    const powers = primeFactors(base).map(f => f.power);
    if (powers.length < 2) continue;                       // a pair needs two coprime sides, each ≥ 2
    const pairs = [];
    for (let mask = 1; mask < (1 << powers.length) - 1; mask++) {
      const a = product(powers.filter((_, i) => mask >> i & 1)), b = base / a;
      if (a > b && a / b <= REAL_RHYTHM_MAX_RANGE) pairs.push([a, b]);
    }
    pairs.sort((p, q) => p[0] - q[0]);                     // one base, several pairs (30 = 6:5 · 10:3 · 15:2): simplest ratio first
    for (const [a, b] of pairs) if (hostsPair(grid, a, b, divisors)) return { key: `${a}:${b}`, values: [a, b], base };
  }
  return null;
}

const cellDistance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// Every grid in one cubic shell around a cell, with its straight-line distance.
function shellGrids(cell, radius) {
  const out = [];
  for (let dx = -radius; dx <= radius; dx++) for (let dy = -radius; dy <= radius; dy++) for (let dz = -radius; dz <= radius; dz++) {
    if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== radius) continue;
    const x = cell[0] + dx, y = cell[1] + dy, z = cell[2] + dz;
    if (x < 0 || y < 0 || z < 0 || x >= SIDE || y >= SIDE || z >= SIDE) continue;
    out.push({ grid: hilbertEncode(x, y, z), distance: Math.hypot(dx, dy, dz) });
  }
  return out;
}

// Nearest member of a family (a multiple of `base`) to a grid, in Hilbert cells. Exact within `maxCells`;
// null when the nearest one is farther. Sparse families are enumerated outright, dense ones by shells.
export function nearestFamilyGrid(fromGrid, base, maxCells = TRAVEL_NEAR_CELLS) {
  const from = hilbertDecode(fromGrid);
  let best = null;
  const offer = (grid, distance) => { if (distance <= maxCells && (!best || distance < best.distance || (distance === best.distance && grid < best.grid))) best = { grid, distance }; };
  if (MAX_TRAVEL_GRID / base < 4096) {
    for (let grid = base; grid <= MAX_TRAVEL_GRID; grid += base) if (gridHasStar(grid)) offer(grid, cellDistance(hilbertDecode(grid), from));
    return best;
  }
  for (let radius = 0; radius <= Math.ceil(maxCells); radius++) {
    if (best && best.distance < radius) break;             // every later shell is at least `radius` away
    for (const { grid, distance } of shellGrids(from, radius)) if (grid >= base && grid % base === 0 && gridHasStar(grid)) offer(grid, distance);
  }
  return best;
}

// The route to a destination grid from wherever the traveller is:
//   { targetGrid, connector, startGrid, webTarget, hop }
// `connector` is the Web to ride, `startGrid` its strand nearest the traveller, `webTarget` where the Web leg
// ends. `hop` is true when webTarget is the penultimate stop and the last leg is a direct one to targetGrid.
export function solveTravelRoute(fromGrid, targetGrid, { nearCells = TRAVEL_NEAR_CELLS } = {}) {
  if (!gridHasStar(targetGrid)) throw new Error(`Grid ${Number(targetGrid).toLocaleString()} holds no rhythms.`);
  const own = lowestOriginConnector(targetGrid);
  const near = own && nearestFamilyGrid(fromGrid, own.base, nearCells);
  if (near) return { targetGrid, connector: own, startGrid: near.grid, webTarget: targetGrid, hop: false };
  // Rare destination: the closest neighbour whose own lowest connector does pass near the traveller. Inside one
  // shell the lowest origin wins (the most common connector), then the shorter last hop.
  const cell = hilbertDecode(targetGrid);
  for (let radius = 1; radius <= HOP_MAX_RADIUS; radius++) {
    const options = [];
    for (const { grid, distance } of shellGrids(cell, radius)) {
      const connector = lowestOriginConnector(grid);
      if (connector) options.push({ grid, distance, connector });
    }
    options.sort((a, b) => a.connector.base - b.connector.base || a.distance - b.distance || a.grid - b.grid);
    for (const option of options) {
      const start = nearestFamilyGrid(fromGrid, option.connector.base, nearCells);
      if (start) return { targetGrid, connector: option.connector, startGrid: start.grid, webTarget: option.grid, hop: true, rareConnector: own };
    }
  }
  throw new Error(`No Web reaches grid ${targetGrid.toLocaleString()} from here.`);
}
