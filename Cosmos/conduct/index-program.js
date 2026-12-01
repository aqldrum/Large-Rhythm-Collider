// index-program.js — a playable row program from an onset index and a chord (Conductor, 2026-12-01). PURE.
// The same fields compactGridAudioProgram sends the row player, with one saving: an event that only repeats the tone its
// layer already has is a silent hold, and is left out. A chord containing 1/1 loses nearly all its events that way. What
// SOUNDS is the same note for note (tests/assert-index-program.mjs drives the real scheduler over both): each layer keeps
// its first occurrence, where the hold memory clears at the loop wrap, and every change of tone, which is all that the
// repeat-cull, the gap table and a deck's mid-cycle seed ever look at. The cycle's last event stays even when silent: a
// deck that joins after the last event it has goes straight to the next cycle, without the wrap that clears its memory.
import { AUDIO_MODES, buildRowScheduleTables, soundedAttacksPerCycle } from '../audio/cosmos-grid-audio-core.js';
import { LAYER_NAMES, maskedActions } from './onset-index.js';

export function programFromIndex(index, mask, { selectionKey = 'all', generation = 0 } = {}) {
  const pool = new Map(), last = [-1, -1, -1, -1], events = [];
  const actions = maskedActions(index, mask), lastTick = actions.length ? actions[actions.length - 1].tick : -1;
  for (const { tick, layer, tone } of actions) {
    if (last[layer] === tone && tick !== lastTick) continue;
    last[layer] = tone;
    const key = layer * 65536 * 16 + tone;
    let action = pool.get(key);
    if (!action) {
      const t = index.tones[tone];
      pool.set(key, action = { layer: LAYER_NAMES[layer], action: 'play', rawRatio: t.rawRatio, rawFraction: t.rawFraction, foldedRatio: t.foldedRatio, fraction: t.fraction });
    }
    const tail = events[events.length - 1];
    if (tail && tail.tick === tick) tail.layerActions.push(action); else events.push({ tick, layerActions: [action] });
  }
  const { eventGaps, seedTable } = buildRowScheduleTables(events, index.grid, true);
  const seen = new Set(), selectedTones = [];
  index.tones.forEach((t, id) => {
    if (!mask[id] || seen.has(t.fraction)) return;
    seen.add(t.fraction);
    const owner = index.ownerOfFraction.get(t.fraction);
    selectedTones.push({ fraction: t.fraction, cents: t.cents, ownerKey: owner?.key ?? null, ownerLayers: owner?.layers ?? null });
  });
  return {
    mode: AUDIO_MODES.CULLED_GRID_ROWS,
    grid: index.grid,
    programKey: `grid:${index.grid}|${selectionKey}|g:${generation}`,
    selectionKey, generation, reflect: true, repeatCull: true,
    layers: [...LAYER_NAMES],
    selectedFractions: selectedTones.map(t => t.fraction),
    selectedTones, events, eventGaps, seedTable,
    soundedAttacks: soundedAttacksPerCycle(events, true, true),
    soundedAttacksNoFundamental: soundedAttacksPerCycle(events, true, false),
  };
}
