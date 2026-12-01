// midi-in.js — MIDI input ports for the Conductor (2026-12-01). One instance a session; `request` is injected.
// Cosmos can also SEND MIDI, by preference to a virtual bus (IAC / loopMIDI), and the main page's players may use the
// same bus. Listening to that bus would have the sky conduct itself, so:
//   • ALL means every input that is not a virtual bus;
//   • a bus is heard only when chosen by name;
//   • and never while it is the port Cosmos is sending to, checked as each message arrives.
export const ALL_INPUTS = 'all';
const VIRTUAL_BUS = /\b(IAC|loopMIDI)\b/i;
export const isVirtualBus = name => VIRTUAL_BUS.test(name || '');

export function createMidiIn({ request = null, onMessage = () => {}, onChange = () => {}, onLost = () => {}, sendingTo = () => null } = {}) {
  const ask = request || (typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function'
    ? () => navigator.requestMIDIAccess({ sysex: false }) : null);
  let access = null, choice = ALL_INPUTS, enabled = false, listening = new Map();   // id → port

  const ports = () => (access ? [...access.inputs.values()].filter(p => p.state !== 'disconnected') : []);
  const wanted = p => (choice === ALL_INPUTS ? !isVirtualBus(p.name) : p.id === choice);
  const blocked = p => !!p.name && p.name === sendingTo();

  function wire() {
    const next = new Map();
    if (enabled) for (const p of ports()) if (wanted(p)) next.set(p.id, p);
    let lost = false;
    for (const [id, p] of listening) if (next.get(id) !== p) { p.onmidimessage = null; lost = true; }
    for (const [id, p] of next) if (listening.get(id) !== p) p.onmidimessage = e => {
      if (!enabled || blocked(p)) return;
      onMessage(e.data, Number.isFinite(e.timeStamp) && e.timeStamp > 0 ? e.timeStamp : performance.now(), p);
    };
    listening = next;
    if (lost) onLost();
    onChange();
  }

  return {
    get supported() { return !!ask; },
    get enabled() { return enabled; },
    get choice() { return choice; },
    /** what can be chosen: [{ id, name, bus, blocked }] */
    inputs: () => ports().map(p => ({ id: p.id, name: p.name || 'MIDI input', bus: isVirtualBus(p.name), blocked: blocked(p) })),
    /** names heard now */
    heard: () => [...listening.values()].filter(p => !blocked(p)).map(p => p.name || 'MIDI input'),
    async enable() {
      if (!ask) return { ok: false, reason: 'This browser has no Web MIDI.' };
      if (!access) {
        try { access = await ask(); } catch { return { ok: false, reason: 'MIDI access was refused.' }; }
        access.onstatechange = () => { if (enabled) wire(); else onChange(); };
      }
      enabled = true;
      wire();
      return { ok: true };
    },
    disable() { if (!enabled) return; enabled = false; wire(); },
    choose(id) { choice = id === ALL_INPUTS || ports().some(p => p.id === id) ? id : ALL_INPUTS; wire(); return choice; },
  };
}
