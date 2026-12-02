// travel-panel.js — the TRAVEL popup (the pin in the top-right row): a destination field and the list of Webs that
// are on. It owns its DOM only. Where things are, how a route is solved and how the ride runs all come in through
// `hooks`, so flight-view stays the one owner of Webs and the camera:
//   webs()                     → [{ id, slot, label, color, visible, homeGrid, originGrid, apexGrid, status, riding }]
//   reaches(webId, grid)       → does this Web pass through the grid?
//   preview(grid)              → Promise<route> (travel-route.js solveTravelRoute)
//   travel(destination, webId) → Promise; rejects with a readable reason
//   tap: { ready() → Promise<boolean>, read(taps) → Promise<ladder> }   (optional; see workers/tap-worker.js)
//   ride(webId, 'anchor'|'origin'|'apex') · toggle(webId) · remove(webId) · cancel() · onOpenChange(open)
import { parseDestination, TRAVEL_NEAR_CELLS } from '../engine/travel-route.js';
import { pickTapDestination } from '../engine/tap-destination.js';

const PREVIEW_DELAY_MS = 180;
const TAP_SILENCE_MS = 1200;      // this long without a tap ends the take
const TAP_MIN = 4;                // fewer taps than this hold no rhythm
const TAP_FINENESS = 0.7;         // opens well out into the cube rather than by the origin
const fmt = n => Number(n).toLocaleString();

// The line under the field once a route is known.
export function routeSummary(route) {
  if (!route) return '';
  const via = `${route.connector.key} Web (origin ${fmt(route.connector.base)})`;
  if (!route.hop) return `Route: ${via}.`;
  const why = route.rareConnector
    ? `Rare grid: its ${route.rareConnector.key} Web has no strand within ${TRAVEL_NEAR_CELLS} cells of you.`
    : `Every rhythm here is past Cosmos's range limit, so this star is silent and has no Web.`;
  return `${why} Route: ${via} to ${fmt(route.webTarget)}, then straight on.`;
}

export function createTravelPanel({ button, panel, hooks }) {
  const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
  const buttonEl = (className, text, onClick) => {
    const node = el('button', className, text); node.type = 'button';
    node.addEventListener('mousedown', e => e.preventDefault());   // a focused button would take SPACE (boost)
    node.addEventListener('click', onClick);
    return node;
  };

  const form = el('form', 'travel-form'), input = el('input', 'travel-input');
  input.type = 'text'; input.autocomplete = 'off'; input.spellcheck = false;
  input.placeholder = 'grid or a:b:c:d'; input.setAttribute('aria-label', 'Destination: a grid, or a rhythm such as 5:4:3');
  const go = el('button', 'travel-go', 'GO'); go.type = 'submit'; go.disabled = true;
  go.addEventListener('mousedown', e => e.preventDefault());
  form.append(input, go);
  const kind = el('div', 'travel-kind'), note = el('div', 'travel-note');
  note.setAttribute('aria-live', 'polite');
  const websHost = el('div', 'travel-webs');
  const destinationSection = el('div', 'help-sec'), websSection = el('div', 'help-sec');
  destinationSection.append(el('div', 'help-h', 'Travel'), form, kind, note);

  // TAP — a pad and a fineness slider. A take becomes a rhythm in the field above; GO travels as if it were typed.
  const tapSection = el('div', 'help-sec travel-tap'); tapSection.hidden = true;
  const pad = buttonEl('travel-pad', 'TAP', () => {}), trace = el('span', 'travel-pad-trace'), padText = el('span', 'travel-pad-text', 'TAP');
  pad.replaceChildren(trace, padText); pad.setAttribute('aria-label', 'Tap a rhythm to travel to');
  const fineRow = el('label', 'travel-fine'), fine = el('input', 'travel-fine-slider');
  fine.type = 'range'; fine.min = '0'; fine.max = '1'; fine.step = '0.01'; fine.value = String(TAP_FINENESS);
  fine.setAttribute('aria-label', 'Fineness: how far out the tapped rhythm lands');
  fineRow.append(el('span', '', 'Fineness'), fine);
  tapSection.append(pad, fineRow);

  // WEBS — folded until asked for.
  const websToggle = buttonEl('help-h travel-fold', '', () => setWebsOpen(!websOpen));
  websToggle.setAttribute('aria-expanded', 'false'); websHost.hidden = true;
  websSection.append(websToggle, websHost);
  panel.replaceChildren(destinationSection, tapSection, websSection);

  let websOpen = false, taps = [], tapTimer = 0, tapTake = 0, ladder = null;
  let destination = parseDestination(''), previewTimer = 0, previewToken = 0, websKey = null, isOpen = false, pending = false;

  const setNote = (text, { warn = false, suggestion = null } = {}) => {
    note.replaceChildren(); note.classList.toggle('warn', warn);
    if (text) note.append(text);
    if (suggestion != null) note.append(' ', buttonEl('travel-link', `Use ${fmt(suggestion)}`, () => { input.value = String(suggestion); read(); input.focus(); }));
  };

  // Read the field: a colon makes it a rhythm (shown with its whole grid), no colon makes it a grid.
  function read() {
    destination = parseDestination(input.value);
    clearTimeout(previewTimer); const token = ++previewToken;
    kind.textContent = destination.kind === 'empty' ? ''
      : destination.kind === 'grid' ? 'Grid'
      : destination.ok ? `Rhythm${destination.reduced ? ` ${destination.reduced}` : ''} · grid ${fmt(destination.grid)}` : 'Rhythm';
    go.disabled = !destination.ok || pending;
    setNote(destination.message || '', { warn: !!destination.message, suggestion: destination.suggestion ?? null });
    refresh(true);
    if (!destination.ok) return;
    const { grid } = destination;
    previewTimer = setTimeout(() => {
      Promise.resolve(hooks.preview(grid)).then(route => { if (token === previewToken) setNote(routeSummary(route)); })
        .catch(error => { if (token === previewToken) setNote(error.message || 'No route found.', { warn: true }); });
    }, PREVIEW_DELAY_MS);
  }

  async function travel(webId = null) {
    if (!destination.ok || pending) return;
    clearTimeout(previewTimer); previewToken++; pending = true; go.disabled = true;
    input.blur();   // hand the keys back to the flight
    try { await hooks.travel(destination, webId); setOpen(false); }
    catch (error) {
      setNote(error.message || 'No route found.', { warn: true });
      if (error.code === 'webs-full') setWebsOpen(true);   // the message asks for one to be cleared
    }
    finally { pending = false; go.disabled = !destination.ok; }
  }

  function tap(event) {
    event.preventDefault();
    if (!taps.length) { trace.replaceChildren(); ladder = null; tapTake++; }
    taps.push(event.timeStamp || performance.now());
    padText.textContent = '';
    drawTaps();
    pad.classList.add('hit'); setTimeout(() => pad.classList.remove('hit'), 70);
    clearTimeout(tapTimer); tapTimer = setTimeout(endTake, TAP_SILENCE_MS);
  }

  function drawTaps() {
    const span = Math.max(2000, taps[taps.length - 1] - taps[0]);
    trace.replaceChildren(...taps.map(t => { const dot = el('i'); dot.style.left = `${(t - taps[0]) / span * 100}%`; return dot; }));
  }

  async function endTake() {
    clearTimeout(tapTimer);
    const take = taps, mine = tapTake; taps = [];
    if (take.length < TAP_MIN) { padText.textContent = 'TAP MORE'; return; }
    let found = [];
    try { found = await hooks.tap.read(take); } catch {}
    if (mine !== tapTake || !isOpen) return;   // a newer take, or the panel has closed
    ladder = found; padText.textContent = found.length ? '' : 'TAP AGAIN';
    if (found.length) placeTake();
  }

  // The take at the current fineness goes into the field, as if it had been typed.
  function placeTake() {
    const rung = pickTapDestination(ladder, Number(fine.value));
    if (!rung) return;
    const text = rung.layers.join(':');
    if (input.value === text) return;
    input.value = text; read();
  }

  function resetTake() { clearTimeout(tapTimer); taps = []; tapTake++; ladder = null; trace.replaceChildren(); padText.textContent = 'TAP'; }

  function setWebsOpen(open) {
    websOpen = open; websHost.hidden = !open;
    websToggle.setAttribute('aria-expanded', String(open));
    refresh(true);
  }

  // The Webs that are on, rebuilt only when something they show has changed (a rebuild under the pointer would
  // swallow the click). Ride progress text updates in place.
  function refresh(force = false) {
    if (!isOpen) return;
    const webs = hooks.webs();
    const title = `Webs${webs.length ? ` · ${webs.length}` : ''}`;
    if (websToggle.textContent !== title) websToggle.textContent = title;
    if (!websOpen) return;
    const target = destination.ok ? destination.grid : null;
    const rows = webs.map(web => ({ ...web, reaches: target != null && hooks.reaches(web.id, target) }));
    const key = JSON.stringify(rows.map(({ status, ...rest }) => rest)) + target;
    if (force || key !== websKey) {
      websKey = key;
      websHost.replaceChildren(...(rows.length ? rows.map(webRow)
        : [el('div', 'help-note', 'None on. Trace one from a rhythm’s connections, or type a destination.')]));
    }
    for (const web of rows) {
      const line = websHost.querySelector(`[data-status="${CSS.escape(web.id)}"]`);
      if (line && line.textContent !== (web.status || '')) line.textContent = web.status || '';
    }
  }

  function webRow(web) {
    const row = el('div', 'travel-web'); row.style.setProperty('--web', web.color); row.classList.toggle('off', !web.visible);
    const head = el('div', 'travel-web-head');
    const name = buttonEl('travel-web-name', `${web.slot === 9 ? 0 : web.slot + 1}  ${web.label}`, () => { hooks.toggle(web.id); refresh(true); });
    name.title = web.visible ? 'Hide this Web' : 'Show this Web'; name.setAttribute('aria-pressed', String(web.visible));
    const clear = buttonEl('travel-web-clear', '×', () => { hooks.remove(web.id); refresh(true); });
    clear.title = 'Clear this Web'; clear.setAttribute('aria-label', `Clear the ${web.label} Web`);
    head.append(name, clear);
    const stops = el('div', 'travel-web-stops');
    if (web.riding) stops.append(buttonEl('travel-stop wide', 'Cancel travel', () => { hooks.cancel(); refresh(true); }));
    else {
      for (const [stop, label, grid] of [['origin', 'Origin', web.originGrid], ['anchor', 'Clicked', web.homeGrid], ['apex', 'Apex', web.apexGrid]]) {
        const ride = buttonEl('travel-stop', null, () => { hooks.ride(web.id, stop); refresh(true); });
        ride.append(el('span', '', label), el('b', '', fmt(grid)));
        ride.title = `Ride this Web to grid ${fmt(grid)}`;
        stops.append(ride);
      }
      if (web.reaches) stops.append(buttonEl('travel-stop wide', `Ride this Web to ${fmt(destination.grid)}`, () => travel(web.id)));
    }
    const status = el('div', 'travel-web-status', web.status || ''); status.dataset.status = web.id;
    row.append(head, stops, status);
    return row;
  }

  function setOpen(open) {
    if (open === isOpen) return;
    isOpen = open;
    panel.classList.toggle('open', open); button.setAttribute('aria-expanded', String(open));
    hooks.onOpenChange?.(open);
    if (open) { read(); input.focus(); input.select(); }
    else { clearTimeout(previewTimer); previewToken++; input.blur(); resetTake(); }
    if (open) hooks.tap?.ready().then(ready => { tapSection.hidden = !ready; }, () => { tapSection.hidden = true; });
  }

  // A destination never holds letters, so the box refuses them: T (which toggles this panel) closes it from
  // inside the box without typing a "t", and pasted or dropped text loses its letters.
  input.addEventListener('input', () => {
    const clean = input.value.replace(/[a-z]/gi, '');
    if (clean !== input.value) { const at = input.selectionStart - (input.value.length - clean.length); input.value = clean; input.setSelectionRange(Math.max(0, at), Math.max(0, at)); }
    if (ladder) resetTake(); read();   // typing takes over from a tapped rhythm
  });
  pad.addEventListener('pointerdown', tap);
  fine.addEventListener('input', placeTake);
  // The box keeps only the keys that write a destination (digits and their separators, editing keys, and
  // Cmd/Ctrl shortcuts like paste). Every other key goes on to the flight, so WASD/QE, the arrows, Space, V, M…
  // all still work while a destination is being set — flight-view reads `data-flight-keys` to allow that.
  // Digits are the exception to the rule above: they type here, and no longer toggle the Web slots.
  input.dataset.flightKeys = '1';
  const BOX_KEYS = new Set(['Backspace', 'Delete', 'Enter', 'Tab', 'Home', 'End']);
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); return; }
    const chord = e.metaKey || e.ctrlKey || e.altKey;
    if (chord || BOX_KEYS.has(e.key)) { e.stopPropagation(); return; }
    if (/^[a-z]$/i.test(e.key)) {
      e.preventDefault();   // letters are never part of a destination
      if (e.key.toLowerCase() === 't') { e.stopPropagation(); if (!e.repeat) setOpen(false); }   // T toggles the panel, from inside the box too
      return;               // any other letter flies on
    }
    if (e.key === ' ' || e.key.startsWith('Arrow')) return;   // boost and steering, as in flight
    if (e.key.length === 1) e.stopPropagation();              // digits and punctuation are typed here
  });
  form.addEventListener('submit', e => { e.preventDefault(); travel(); });
  panel.addEventListener('wheel', e => e.stopPropagation(), { passive: true });
  button.addEventListener('mousedown', e => e.preventDefault());
  button.addEventListener('click', () => setOpen(!isOpen));

  return { setOpen, refresh, get open() { return isOpen; } };
}
