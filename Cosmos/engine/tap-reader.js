// tap-reader.js — the page's side of the tap worker: started on first use, asked once whether it can read taps.
export function createTapReader(makeWorker) {
  let worker = null, nextId = 0, readyPromise = null;
  const pending = new Map();
  const fail = reason => { for (const job of pending.values()) job.reject(new Error(reason)); pending.clear(); };
  const ask = message => new Promise((resolve, reject) => {
    if (!worker) {
      worker = makeWorker();
      worker.onmessage = ({ data }) => {
        const job = pending.get(data?.id); if (!job) return;
        pending.delete(data.id);
        if (data.error) job.reject(new Error(data.error)); else job.resolve(data.result);
      };
      worker.onerror = event => { event.preventDefault?.(); fail(event.message || 'Tap worker failed'); };
    }
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, ...message });
  });
  return {
    ready: () => (readyPromise ??= ask({ op: 'ready' }).catch(() => false)),
    read: taps => ask({ op: 'read', taps }),
  };
}
