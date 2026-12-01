import { compileGridAudioProgram } from '../audio/cosmos-grid-audio-core.js?v=2';
import { buildOnsetIndex, onsetIndexTransferables } from '../conduct/onset-index.js';

self.onmessage = event => {
  const { id, ...payload } = event.data || {};
  try {
    const started = performance.now();
    if (payload.op === 'index') {   // Conductor: a star's chord-independent onsets
      const result = buildOnsetIndex(payload);
      self.postMessage({ id, result, compileMs: performance.now() - started }, onsetIndexTransferables(result));
      return;
    }
    const result = compileGridAudioProgram(payload);
    self.postMessage({ id, result, compileMs: performance.now() - started });
  } catch (error) {
    self.postMessage({ id, error: error?.message || String(error) });
  }
};
