// tap-worker.js — taps in, the ladder of destinations out, off the flight thread (a take costs ~25–110 ms).
// The interpreter is the shared Capture module; what is Cosmos's own is turning its periods into destinations.
import { buildCandidateFleet } from '../../Capture/signal-to-polyrhythm.js';
import { tapLadder } from '../engine/tap-destination.js';

const FINENESS = 0.5;   // the interpreter's own lever: how readily it names a pulse. Distance is the panel's slider.

self.onmessage = event => {
  const { id, op, taps } = event.data || {};
  try {
    if (op === 'ready') { self.postMessage({ id, result: true }); return; }
    const { diagnostics } = buildCandidateFleet(taps.map(tMs => ({ tMs })), { fineness: FINENESS });
    self.postMessage({ id, result: tapLadder(diagnostics.periods || []) });
  } catch (error) {
    self.postMessage({ id, error: error?.message || String(error) });
  }
};
