// grainz web emulator: the panel (build/panel.wasm, the real panel firmware) on the
// left, the room on the right: emulated boxes (build/box.wasm, the real AMY box
// firmware, one instance each, in box_worker.js), each heard through its own HRTF
// panner at its place in the room, from the listener's place.
'use strict';
const $ = id => document.getElementById(id);
const ROOM_W = 12, ROOM_H = 8;          // metres
const SR = 22050;                        // the boxes' rate; the whole audio graph runs at it
const LS_KEY = 'grainz-emu-room-v3';
const PANEL_DIR = '/home/web_user/.grains_panel_sim';   // the panel's saves (store.cpp, sim layout), in IndexedDB
// The default room: 5 groups of 5; each group has one box of each of these banks (the
// bass bank on a bass box), in a different order per group, so every instrument is
// spread evenly around the ring (5 of each)
const DEFAULT_BANKS = ['cello', 'vibraphone', 'flute', 'kalimba', 'tuba'];
const GROUP_SIZE = DEFAULT_BANKS.length;
const DEFAULT_BASS = 'tuba';
const GROUP_COLORS = ['#ffb000', '#5fb8ff', '#9fd36a', '#e0604a', '#c58cff', '#4fd6c4', '#ff7fb0', '#d8d06a'];

// ---------------------------------------------------------------- state
const room = { boxes: [], listener: { x: ROOM_W / 2, y: ROOM_H / 2, a: -Math.PI / 2 } };
const live = new Map();                  // id -> { led, mode, src, online, hb, node, gain, filt, panner, con }
let banks = [], fleet = [];
let selected = new Set(), conBox = null;
let ctx = null, master = null, worker = null, workerReady = false, panel = null;
let txCount = 0, rxCount = 0, underFrames = 0;

function save() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(room)); } catch (e) {}
}
function load() {             // false = nothing saved: a first start
  try {
    const r = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (r && Array.isArray(r.boxes)) { Object.assign(room, r); return true; }
  } catch (e) {}
  return false;
}
function defaultSpecs() {
  const specs = [];
  for (let g = 0; g < 5; g++)
    for (let i = 0; i < GROUP_SIZE; i++) {
      const bank = DEFAULT_BANKS[(i + g * 2) % GROUP_SIZE];
      const id = ((0xa30000 + g * 0x1000 + i * 0x111 + 0x2c) & 0xffffff).toString(16);
      specs.push({ id, kind: bank === DEFAULT_BASS ? 'bass' : 'small', bank: bank + '.bin', group: g });
    }
  return specs;
}

// ---------------------------------------------------------------- saved state: the room + the panel's saves
function panelFiles(dir = PANEL_DIR, rel = '', out = {}) {
  const FS = panel.FS;
  for (const n of FS.readdir(dir)) {
    if (n === '.' || n === '..') continue;
    const p = dir + '/' + n, r = rel ? rel + '/' + n : n;
    if (FS.isDir(FS.stat(p).mode)) panelFiles(p, r, out);
    else {
      const b = FS.readFile(p);
      let bin = '';
      for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
      out[r] = btoa(bin);
    }
  }
  return out;
}
function wipePanel(dir = PANEL_DIR) {
  const FS = panel.FS;
  for (const n of FS.readdir(dir)) {
    if (n === '.' || n === '..') continue;
    const p = dir + '/' + n;
    if (FS.isDir(FS.stat(p).mode)) { wipePanel(p); FS.rmdir(p); } else FS.unlink(p);
  }
}
function writePanel(files) {
  const FS = panel.FS;
  for (const [r, b64] of Object.entries(files)) {
    const p = PANEL_DIR + '/' + r;
    FS.mkdirTree(p.slice(0, p.lastIndexOf('/')));
    const bin = atob(b64), b = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    FS.writeFile(p, b);
  }
}
function restartWith(fn) {     // change the saved state, then start the whole system again
  fn();
  panel.FS.syncfs(false, () => location.reload());
}
function saveState() {
  const state = { format: 'grainz-emu', version: 1, saved: new Date().toISOString(), room, panel: panelFiles() };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(state)], { type: 'application/json' }));
  const d = new Date(), z = n => String(n).padStart(2, '0');
  a.download = `grainz-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function loadState(file) {
  const r = new FileReader();
  r.onload = () => {
    let st;
    try { st = JSON.parse(r.result); } catch (e) { alert('Not a grainz state file.'); return; }
    if (st.format !== 'grainz-emu' || !st.room || !st.panel) { alert('Not a grainz state file.'); return; }
    restartWith(() => {
      localStorage.setItem(LS_KEY, JSON.stringify(st.room));
      wipePanel();
      writePanel(st.panel);
    });
  };
  r.readAsText(file);
}
function resetState() {
  if (!confirm('Start again from the default room (25 boxes, 5 groups of 5)? The panel forgets its layers, cues and sequences.')) return;
  restartWith(() => { localStorage.removeItem(LS_KEY); wipePanel(); });
}
const randId = () => {
  let id;
  do id = ((Math.random() * 0xffffff) | 0).toString(16).padStart(6, '0');
  while (room.boxes.some(b => b.id === id));
  return id;
};
const bankInfo = file => banks.find(b => b.file === file);
const bankLabel = file => { const b = bankInfo(file); return b ? b.spec.split(':')[0] : 'organ'; };

// ---------------------------------------------------------------- panel
const pcon = $('pcon');
let pbuf = '';
function pconWrite(s) {
  pbuf += s;
  if (pbuf.length > 60000) pbuf = pbuf.slice(-50000);
  schedulePcon();
}
let pconPending = false;
function schedulePcon() {
  if (pconPending) return;
  pconPending = true;
  requestAnimationFrame(() => {
    pconPending = false;
    const stick = pcon.scrollTop + pcon.clientHeight >= pcon.scrollHeight - 8;
    pcon.textContent = pbuf;
    if (stick) pcon.scrollTop = pcon.scrollHeight;
  });
}
function panelCmd(line) {
  if (panel) panel.ccall('web_serial', null, ['string'], [line]);
}

async function startPanel() {
  panel = await PanelModule({
    onSerial: pconWrite,
    onRadio: text => {
      txCount++;
      if (worker && workerReady) worker.postMessage({ t: 'rx', text });
      return true;
    },
    onSynced: () => {
      if (firstStart) wipePanel();                    // a new room: the panel starts from nothing too
      panel._web_synced($('intro').checked ? 1 : 0);
      if (firstStart) { addBoxes(defaultSpecs()); arrangeRing(); }
      setInterval(() => panel._web_cond(), 4);
      // the panel's saves -> IndexedDB: often, and when the page goes away, so a reload doesn't
      // keep one save (the voice store) and lose another (layer membership)
      let syncing = false;
      const sync = () => { if (syncing) return; syncing = true; panel.FS.syncfs(false, () => { syncing = false; }); };
      setInterval(sync, 1000);
      addEventListener('pagehide', sync);
      document.addEventListener('visibilitychange', () => { if (document.hidden) sync(); });
      requestAnimationFrame(frame);
    },
  });
}

const screen = $('screen'), sctx = screen.getContext('2d');
const img = sctx.createImageData(800, 480);
const rgba = new Uint32Array(img.data.buffer);
const lut565 = new Uint32Array(65536);
for (let c = 0; c < 65536; c++) {
  const r = (c >> 11) & 31, g = (c >> 5) & 63, b = c & 31;
  lut565[c] = 0xff000000 | (((b << 3) | (b >> 2)) << 16) | (((g << 2) | (g >> 4)) << 8) | ((r << 3) | (r >> 2));
}
// the panel's loop() runs on animation frames; when the page is hidden (no frames)
// a timer keeps it going, so the panel still works in a background tab
let lastFrame = 0;
setInterval(() => {
  if (panel && panel._web_frame && performance.now() - lastFrame > 150) { panel._web_frame(); status(performance.now()); }
}, 30);
function frame() {
  lastFrame = performance.now();
  panel._web_frame();
  if (panel._web_fb_dirty()) {
    const fb = new Uint16Array(panel.HEAPU16.buffer, panel._web_fb(), 800 * 480);
    for (let i = 0; i < fb.length; i++) rgba[i] = lut565[fb[i]];
    sctx.putImageData(img, 0, 0);
  }
  drawRoom();
  requestAnimationFrame(frame);
}

// touch: the canvas in panel pixels
let touching = false;
function touchAt(e, down) {
  const r = screen.getBoundingClientRect();
  const x = Math.max(0, Math.min(799, Math.round((e.clientX - r.left) * 800 / r.width)));
  const y = Math.max(0, Math.min(479, Math.round((e.clientY - r.top) * 480 / r.height)));
  if (panel && panel._web_touch) panel._web_touch(x, y, down ? 1 : 0);
}
screen.addEventListener('pointerdown', e => { touching = true; screen.setPointerCapture(e.pointerId); touchAt(e, true); });
screen.addEventListener('pointermove', e => { if (touching) touchAt(e, true); });
screen.addEventListener('pointerup', e => { touching = false; touchAt(e, false); });
screen.addEventListener('pointercancel', e => { touching = false; touchAt(e, false); });

$('pin').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  const v = e.target.value.trim();
  if (!v) return;
  pconWrite('> ' + v + '\n');
  panelCmd(v);
  e.target.value = '';
});
$('pclear').onclick = () => { pbuf = ''; schedulePcon(); };

// ---------------------------------------------------------------- audio + boxes
async function startAudio() {
  ctx = new AudioContext({ sampleRate: SR, latencyHint: 'interactive' });
  await ctx.audioWorklet.addModule('box_worklet.js');
  master = ctx.createGain();
  master.gain.value = +$('vol').value;
  const comp = ctx.createDynamicsCompressor();         // a room of 40 boxes adds up
  comp.threshold.value = -10; comp.knee.value = 6; comp.ratio.value = 4;
  master.connect(comp).connect(ctx.destination);
  const clock = new AudioWorkletNode(ctx, 'clock', { numberOfOutputs: 1 });
  clock.connect(ctx.destination);                       // (silent) keeps it running
  const ch = new MessageChannel();
  clock.port.postMessage(ch.port1, [ch.port1]);
  worker = new Worker('box_worker.js');
  worker.onmessage = onWorker;
  worker.postMessage({ t: 'init', clock: ch.port2 }, [ch.port2]);
  setListener();
  if (ctx.state !== 'running') await ctx.resume();
}

function onWorker(e) {
  const m = e.data;
  if (m.t === 'ready') {
    workerReady = true;
    for (const b of room.boxes) attach(b);
  } else if (m.t === 'tx') {
    rxCount++;
    const L = live.get(m.id);
    if (L && m.text.startsWith('HI:')) L.hb = performance.now();
    if (panel) panel.ccall('web_rx', null, ['string', 'string'], ['8cad92' + m.id, m.text]);
  } else if (m.t === 'con') {
    const L = live.get(m.id);
    if (!L) return;
    L.con += m.s;
    if (L.con.length > 30000) L.con = L.con.slice(-24000);
    if (conBox === m.id) scheduleBcon();
  } else if (m.t === 'state') {
    underFrames += m.under;
    for (const [id, led, mode, src] of m.s) {
      const L = live.get(id);
      if (L) { L.led = led; L.mode = mode; L.src = src; }
    }
  }
}

function speakerChain(L, kind) {
  const on = $('spk').checked;
  // a 40 mm speaker has almost nothing below ~200 Hz; the 3" bass box goes to ~60 Hz
  L.filt.type = 'highpass';
  L.filt.frequency.value = on ? (kind === 'bass' ? 60 : 210) : 10;
  L.filt.Q.value = 0.8;
}

function attach(b) {
  if (!ctx || !workerReady || live.get(b.id)?.node) return;
  const L = live.get(b.id) || { led: 0, mode: -1, src: -1, hb: 0, con: '' };
  L.node = new AudioWorkletNode(ctx, 'box-out', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
  L.filt = ctx.createBiquadFilter();
  L.gain = ctx.createGain();
  L.panner = new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 1, maxDistance: 40, rolloffFactor: 1.2 });
  speakerChain(L, b.kind);
  L.node.connect(L.filt).connect(L.gain).connect(L.panner).connect(master);
  live.set(b.id, L);
  place(b);
  const ch = new MessageChannel();
  L.node.port.postMessage(ch.port1, [ch.port1]);
  worker.postMessage({ t: 'add', id: b.id, kind: b.kind, bank: b.bank, on: b.on, port: ch.port2 }, [ch.port2]);
}
function detach(id) {
  const L = live.get(id);
  if (!L) return;
  if (L.node) { L.node.disconnect(); L.panner.disconnect(); }
  live.delete(id);
  if (worker) worker.postMessage({ t: 'remove', id });
}
function place(b) {
  const L = live.get(b.id);
  if (!L || !L.panner) return;
  const t = ctx.currentTime;
  L.panner.positionX.setTargetAtTime(b.x, t, 0.02);
  L.panner.positionY.setTargetAtTime(0.15, t, 0.02);  // on the floor
  L.panner.positionZ.setTargetAtTime(b.y, t, 0.02);
}
function setListener() {
  if (!ctx) return;
  const l = ctx.listener, p = room.listener, t = ctx.currentTime;
  l.positionX.setTargetAtTime(p.x, t, 0.02);
  l.positionY.setTargetAtTime(1.2, t, 0.02);
  l.positionZ.setTargetAtTime(p.y, t, 0.02);
  l.forwardX.setTargetAtTime(Math.cos(p.a), t, 0.02);
  l.forwardY.setTargetAtTime(0, t, 0.02);
  l.forwardZ.setTargetAtTime(Math.sin(p.a), t, 0.02);
  l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
}
function power(b, on) {
  b.on = on;
  if (worker) worker.postMessage({ t: 'power', id: b.id, on });
  save();
}

function addBoxes(specs) {          // [{id?, kind, bank, group, x?, y?}]
  const known = [], groups = [];
  for (const s of specs) {
    const b = { id: s.id || randId(), kind: s.kind || 'small', bank: s.bank || '', group: s.group ?? -1, on: true,
                x: s.x ?? ROOM_W / 2 + (Math.random() - 0.5) * 3, y: s.y ?? ROOM_H / 2 + (Math.random() - 0.5) * 2 };
    if (room.boxes.some(o => o.id === b.id)) continue;
    room.boxes.push(b);
    known.push(b.id);
    if (b.group >= 0) groups.push(b);
    attach(b);
  }
  for (let k = 0; k < known.length; k += 10) panelCmd('vknow ' + known.slice(k, k + 10).join(','));   // the panel's box list
  for (const b of groups) panelCmd(`group ${b.id} ${b.group}`);
  save();
  return known;
}

// groups in a ring, A at the top, clockwise (as the boxes stand around the room)
function arrangeRing() {
  const byG = new Map();
  for (const b of room.boxes) {
    const g = b.group >= 0 ? b.group : 99;
    if (!byG.has(g)) byG.set(g, []);
    byG.get(g).push(b);
  }
  const gs = [...byG.keys()].sort((a, b) => a - b), n = gs.length;
  const cx = ROOM_W / 2, cy = ROOM_H / 2, rx = ROOM_W * 0.36, ry = ROOM_H * 0.34;
  gs.forEach((g, k) => {
    const a = -Math.PI / 2 + (2 * Math.PI * k) / n;
    const gx = cx + rx * Math.cos(a), gy = cy + ry * Math.sin(a);
    const list = byG.get(g), cols = Math.ceil(Math.sqrt(list.length));
    list.forEach((b, i) => {
      b.x = gx + ((i % cols) - (cols - 1) / 2) * 0.55;
      b.y = gy + (Math.floor(i / cols) - (Math.ceil(list.length / cols) - 1) / 2) * 0.55;
      place(b);
    });
  });
  room.listener = { x: cx, y: cy, a: -Math.PI / 2 };
  setListener();
  save();
}

// ---------------------------------------------------------------- room view
const rc = $('room'), rx = rc.getContext('2d');
let view = { s: 50, ox: 0, oy: 0, dpr: 1 };
function layout() {
  const r = rc.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  rc.width = Math.round(r.width * dpr); rc.height = Math.round(r.height * dpr);
  const s = Math.min((r.width - 30) / ROOM_W, (r.height - 30) / ROOM_H);
  view = { s, ox: (r.width - ROOM_W * s) / 2, oy: (r.height - ROOM_H * s) / 2, dpr };
}
new ResizeObserver(layout).observe(rc);
const toPx = (x, y) => [view.ox + x * view.s, view.oy + y * view.s];
const toM = (px, py) => [(px - view.ox) / view.s, (py - view.oy) / view.s];

// The box's LED value as the firmware writes it: at most 0.4 of full (LED_BRIGHTNESS), a
// drone at half of that times its level (~25/255) - bright on a real LED, near black on a
// screen. Shown as its hue at full colour, k = its brightness against the most the
// firmware gives (102), square-rooted (perceived)
function ledColor(v) {
  if (v < 0) return null;
  const r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255, m = Math.max(r, g, b);
  if (!m) return null;
  return [Math.round(r / m * 255), Math.round(g / m * 255), Math.round(b / m * 255), Math.sqrt(Math.min(1, m / 102))];
}
function drawRoom() {
  const { s, dpr } = view;
  rx.setTransform(dpr, 0, 0, dpr, 0, 0);
  rx.clearRect(0, 0, rc.width, rc.height);
  // floor + metre grid
  const [x0, y0] = toPx(0, 0);
  rx.fillStyle = '#120e09';
  rx.fillRect(x0, y0, ROOM_W * s, ROOM_H * s);
  rx.strokeStyle = '#211a10'; rx.lineWidth = 1;
  rx.beginPath();
  for (let i = 0; i <= ROOM_W; i++) { const [x] = toPx(i, 0); rx.moveTo(x + 0.5, y0); rx.lineTo(x + 0.5, y0 + ROOM_H * s); }
  for (let j = 0; j <= ROOM_H; j++) { const [, y] = toPx(0, j); rx.moveTo(x0, y + 0.5); rx.lineTo(x0 + ROOM_W * s, y + 0.5); }
  rx.stroke();
  rx.strokeStyle = '#3a2e1c'; rx.strokeRect(x0 + 0.5, y0 + 0.5, ROOM_W * s, ROOM_H * s);
  rx.fillStyle = '#5a4a32'; rx.font = '11px ui-monospace, Menlo, monospace';
  rx.fillText(`${ROOM_W} x ${ROOM_H} m`, x0 + 4, y0 + ROOM_H * s - 5);

  const now = performance.now();
  const bs = Math.max(16, 0.32 * s);
  for (const b of room.boxes) {
    const L = live.get(b.id) || {};
    const [px, py] = toPx(b.x, b.y);
    const online = b.on && L.mode !== undefined && L.mode >= 0;
    const c = online ? ledColor(L.led) : null;
    if (c) {                                            // the LED's glow on the floor
      const k = c[3];
      const gr = rx.createRadialGradient(px, py, 0, px, py, bs * 2.2);
      gr.addColorStop(0, `rgba(${c[0]},${c[1]},${c[2]},${0.6 * k + 0.15})`);
      gr.addColorStop(1, `rgba(${c[0]},${c[1]},${c[2]},0)`);
      rx.fillStyle = gr;
      rx.fillRect(px - bs * 2.2, py - bs * 2.2, bs * 4.4, bs * 4.4);
    }
    const big = b.kind === 'bass' ? 1.35 : 1;
    const w = bs * big;
    rx.fillStyle = !b.on ? '#1a1611' : online ? '#2a2117' : '#221c14';
    rx.fillRect(px - w / 2, py - w / 2, w, w);
    rx.lineWidth = selected.has(b.id) ? 2.5 : 1.2;
    rx.strokeStyle = selected.has(b.id) ? '#ffffff' : b.group >= 0 ? GROUP_COLORS[b.group % 8] : '#6b5a40';
    if (!b.on) rx.strokeStyle = '#3a332a';
    rx.strokeRect(px - w / 2, py - w / 2, w, w);
    // the LED itself
    rx.beginPath();
    rx.arc(px, py, w * 0.2, 0, Math.PI * 2);
    const lk = c ? 0.45 + 0.55 * c[3] : 0;
    rx.fillStyle = c ? `rgb(${Math.round(c[0] * lk)},${Math.round(c[1] * lk)},${Math.round(c[2] * lk)})` : '#3b3227';
    rx.fill();
    if (selected.has(b.id) || b.id === hoverId || s > 95) {      // labels only where they don't pile up
      rx.fillStyle = b.on ? '#c8b896' : '#5a5040';
      rx.textAlign = 'center';
      rx.fillText(b.id, px, py + w / 2 + 11);
      { rx.fillStyle = '#7d6e58'; rx.fillText(bankLabel(b.bank) + (b.group >= 0 ? ' ' + 'ABCDEFGH'[b.group] : ''), px, py + w / 2 + 23); }
      rx.textAlign = 'left';
    }
  }
  // the listener: a head, nose = facing
  const p = room.listener, [lx, ly] = toPx(p.x, p.y), hr = Math.max(9, 0.22 * s);
  rx.save();
  rx.translate(lx, ly); rx.rotate(p.a);
  rx.fillStyle = '#ffb000';
  rx.beginPath(); rx.moveTo(hr * 1.55, 0); rx.lineTo(hr * 0.6, -hr * 0.45); rx.lineTo(hr * 0.6, hr * 0.45); rx.closePath(); rx.fill();
  rx.beginPath(); rx.arc(0, 0, hr, 0, Math.PI * 2); rx.fill();
  rx.fillStyle = '#6b4a00';
  rx.beginPath(); rx.ellipse(0, -hr, hr * 0.28, hr * 0.42, 0, 0, Math.PI * 2); rx.fill();
  rx.beginPath(); rx.ellipse(0, hr, hr * 0.28, hr * 0.42, 0, 0, Math.PI * 2); rx.fill();
  rx.restore();
  // marquee
  if (drag && drag.kind === 'marquee') {
    rx.strokeStyle = '#ffb000'; rx.setLineDash([4, 3]);
    rx.strokeRect(drag.x0, drag.y0, drag.x1 - drag.x0, drag.y1 - drag.y0);
    rx.setLineDash([]);
  }
  status(now);
}

let drag = null, hoverId = null;
function hit(px, py) {
  const p = room.listener, [lx, ly] = toPx(p.x, p.y);
  if (Math.hypot(px - lx, py - ly) < Math.max(12, 0.3 * view.s)) return { listener: true };
  const bs = Math.max(16, 0.32 * view.s);
  for (let i = room.boxes.length - 1; i >= 0; i--) {
    const b = room.boxes[i], [bx, by] = toPx(b.x, b.y), w = bs * (b.kind === 'bass' ? 1.35 : 1) / 2 + 3;
    if (Math.abs(px - bx) <= w && Math.abs(py - by) <= w) return { box: b };
  }
  return {};
}
const clampX = x => Math.max(0.15, Math.min(ROOM_W - 0.15, x)), clampY = y => Math.max(0.15, Math.min(ROOM_H - 0.15, y));
rc.addEventListener('pointerdown', e => {
  const r = rc.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
  const h = hit(px, py);
  rc.setPointerCapture(e.pointerId);
  if (h.listener) { drag = { kind: 'listener' }; return; }
  if (h.box) {
    if (e.shiftKey) { selected.has(h.box.id) ? selected.delete(h.box.id) : selected.add(h.box.id); }
    else if (!selected.has(h.box.id)) selected = new Set([h.box.id]);
    const [mx, my] = toM(px, py);
    drag = { kind: 'boxes', mx, my, start: room.boxes.filter(b => selected.has(b.id)).map(b => [b, b.x, b.y]) };
    conBox = h.box.id;
  } else {
    if (!e.shiftKey) selected.clear();
    drag = { kind: 'marquee', x0: px, y0: py, x1: px, y1: py, base: new Set(selected) };
  }
  showSel();
});
rc.addEventListener('pointermove', e => {
  if (!drag) {
    const r = rc.getBoundingClientRect(), h = hit(e.clientX - r.left, e.clientY - r.top);
    hoverId = h.box ? h.box.id : null;
    rc.style.cursor = h.box || h.listener ? 'grab' : 'default';
    return;
  }
  const r = rc.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
  const [mx, my] = toM(px, py);
  if (drag.kind === 'listener') {
    room.listener.x = clampX(mx); room.listener.y = clampY(my);
    setListener();
  } else if (drag.kind === 'boxes') {
    for (const [b, x, y] of drag.start) { b.x = clampX(x + mx - drag.mx); b.y = clampY(y + my - drag.my); place(b); }
  } else if (drag.kind === 'marquee') {
    drag.x1 = px; drag.y1 = py;
    selected = new Set(drag.base);
    const [ax, ay] = toM(Math.min(drag.x0, px), Math.min(drag.y0, py)), [bx, by] = toM(Math.max(drag.x0, px), Math.max(drag.y0, py));
    for (const b of room.boxes) if (b.x >= ax && b.x <= bx && b.y >= ay && b.y <= by) selected.add(b.id);
  }
});
rc.addEventListener('pointerup', () => {
  if (drag && drag.kind !== 'marquee') save();
  if (drag && drag.kind === 'marquee') showSel();
  drag = null;
});
rc.addEventListener('wheel', e => {
  const r = rc.getBoundingClientRect();
  if (!hit(e.clientX - r.left, e.clientY - r.top).listener) return;
  e.preventDefault();
  room.listener.a += Math.sign(e.deltaY) * 0.12;
  setListener();
  save();
}, { passive: false });
window.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected.size) {
    for (const id of selected) { detach(id); room.boxes = room.boxes.filter(b => b.id !== id); }
    selected.clear(); save(); showSel();
  }
});

// ---------------------------------------------------------------- selection panel + box console
const bcon = $('bcon');
let bconPending = false;
function scheduleBcon() {
  if (bconPending) return;
  bconPending = true;
  requestAnimationFrame(() => {
    bconPending = false;
    const L = conBox && live.get(conBox);
    const stick = bcon.scrollTop + bcon.clientHeight >= bcon.scrollHeight - 8;
    bcon.textContent = L ? L.con : '';
    if (stick) bcon.scrollTop = bcon.scrollHeight;
  });
}
const MODE = ['off', 'drone', 'pulse'];
const SRC = ['organ', 'noise', 'sample', 'juno', 'piano', 'drums', 'smear'];
function showSel() {
  const sel = room.boxes.filter(b => selected.has(b.id));
  const body = $('selbody');
  $('bin').disabled = !conBox;
  $('bcontitle').textContent = conBox ? `box ${conBox} console (USB)` : 'box console';
  scheduleBcon();
  if (!sel.length) {
    $('seltitle').textContent = 'no box selected';
    body.innerHTML = '<span class="hint">Click a box. Drag boxes and the listener; scroll over the listener to turn it. Shift-click or drag a frame to select several; Delete removes them.</span>';
    return;
  }
  const opts = ['<option value="">organ only</option>'].concat(banks.map(k => `<option value="${k.file}">${k.spec} (${k.n})</option>`)).join('');
  const gopts = ['<option value="-1">none</option>'].concat([...'ABCDEFGH'].map((g, i) => `<option value="${i}">${g}</option>`)).join('');
  if (sel.length === 1) {
    const b = sel[0];
    $('seltitle').textContent = `box ${b.id}`;
    body.innerHTML = `<div class="kv"><span>power</span><span id="spow"></span><span>playing</span><span id="splay"></span>
      <span>kind</span><span><select id="skind"><option>small</option><option>bass</option></select></span>
      <span>bank</span><span><select id="sbank">${opts}</select></span>
      <span>group</span><span><select id="sgroup">${gopts}</select></span>
      <span>place</span><span>${b.x.toFixed(1)}, ${b.y.toFixed(1)} m</span></div>
      <div class="toolbar"><button id="spower"></button><button id="sreboot">Reboot</button><button id="sdel">Remove</button></div>
      <span class="hint">bank / kind changes reflash the box (it reboots).</span>`;
    $('skind').value = b.kind; $('sbank').value = b.bank; $('sgroup').value = b.group;
    $('skind').onchange = e => { b.kind = e.target.value; reflash(b); };
    $('sbank').onchange = e => { b.bank = e.target.value; reflash(b); };
    $('sgroup').onchange = e => { b.group = +e.target.value; panelCmd(`group ${b.id} ${b.group}`); save(); };
  } else {
    $('seltitle').textContent = `${sel.length} boxes`;
    body.innerHTML = `<div class="kv"><span>group</span><span><select id="sgroup"><option value="">-</option>${gopts}</select></span>
      <span>bank</span><span><select id="sbank"><option value="-">-</option>${opts}</select></span></div>
      <div class="toolbar"><button id="spower"></button><button id="sreboot">Reboot</button><button id="sdel">Remove</button></div>`;
    $('sgroup').onchange = e => { if (e.target.value === '') return; for (const b of sel) { b.group = +e.target.value; panelCmd(`group ${b.id} ${b.group}`); } save(); };
    $('sbank').onchange = e => { if (e.target.value === '-') return; for (const b of sel) { b.bank = e.target.value; reflash(b); } };
  }
  const anyOn = sel.some(b => b.on);
  $('spower').textContent = anyOn ? 'Power off' : 'Power on';
  $('spower').onclick = () => { for (const b of sel) power(b, !anyOn); showSel(); };
  $('sreboot').onclick = () => { for (const b of sel) if (b.on) { power(b, false); power(b, true); } };
  $('sdel').onclick = () => { for (const b of sel) { detach(b.id); room.boxes = room.boxes.filter(o => o !== b); } selected.clear(); save(); showSel(); };
  updateSel();
}
function updateSel() {
  const sel = room.boxes.filter(b => selected.has(b.id));
  if (sel.length !== 1 || !$('spow')) return;
  const b = sel[0], L = live.get(b.id) || {};
  $('spow').innerHTML = b.on ? '<span class="on">on</span>' : '<span class="offc">off</span>';
  $('splay').textContent = L.mode >= 0 ? `${MODE[L.mode] || L.mode} / ${SRC[L.src] || L.src}` : b.on ? 'booting' : '-';
}
function reflash(b) {          // a different bank / speaker = a USB flash: the box starts again with it
  detach(b.id);
  attach(b);
  save();
}
$('bin').addEventListener('keydown', e => {
  if (e.key !== 'Enter' || !conBox || !worker) return;
  const v = e.target.value;
  const L = live.get(conBox);
  if (L) { L.con += '> ' + v + '\n'; scheduleBcon(); }
  worker.postMessage({ t: 'console', id: conBox, line: v });
  e.target.value = '';
});
$('bclear').onclick = () => { const L = conBox && live.get(conBox); if (L) { L.con = ''; scheduleBcon(); } };

// ---------------------------------------------------------------- toolbar + header
$('add').onclick = () => {
  const n = Math.max(1, Math.min(20, +$('addn').value || 1)), g = +$('addgroup').value;
  const cx = ROOM_W / 2 + (Math.random() - 0.5) * 4, cy = ROOM_H / 2 + (Math.random() - 0.5) * 3, cols = Math.ceil(Math.sqrt(n));
  const specs = [];
  for (let i = 0; i < n; i++)
    specs.push({ kind: $('addkind').value, bank: $('addbank').value, group: g,
                 x: clampX(cx + ((i % cols) - (cols - 1) / 2) * 0.45), y: clampY(cy + (Math.floor(i / cols) - (cols - 1) / 2) * 0.45) });
  selected = new Set(addBoxes(specs));
  conBox = [...selected][0];
  showSel();
};
$('fleet').onclick = () => {
  const specs = fleet.filter(f => !room.boxes.some(b => b.id === f.id))
    .map((f, i) => ({ id: f.id, kind: f.kind, bank: banks.find(k => k.spec === f.bank)?.file || '', group: Math.floor(i / 10) }));
  addBoxes(specs);
  arrangeRing();
};
$('ring').onclick = arrangeRing;
$('powerall').onclick = () => { for (const b of room.boxes) if (!b.on) power(b, true); showSel(); };
$('clearroom').onclick = () => {
  if (!confirm('Remove every box from the room? (The panel keeps its own settings for them.)')) return;
  for (const b of room.boxes) detach(b.id);
  room.boxes = []; selected.clear(); conBox = null; save(); showSel();
};
$('vol').oninput = e => { if (master) master.gain.setTargetAtTime(+e.target.value, ctx.currentTime, 0.03); };
$('loss').oninput = e => {
  $('lossv').textContent = Math.round(e.target.value * 100) + '%';
  if (worker) worker.postMessage({ t: 'loss', v: +e.target.value });
};
$('spk').onchange = () => { for (const b of room.boxes) { const L = live.get(b.id); if (L && L.filt) speakerChain(L, b.kind); } };
$('start').onclick = async () => {
  $('overlay').style.display = 'none';
  await startAudio();
};

let lastStat = 0;
function status(now) {
  if (now - lastStat < 250) return;
  lastStat = now;
  const on = room.boxes.filter(b => b.on).length;
  const playing = room.boxes.filter(b => { const L = live.get(b.id); return b.on && L && L.mode > 0; }).length;
  $('stat').textContent = `${room.boxes.length} boxes, ${on} on, ${playing} playing | radio: panel sent ${txCount}, boxes sent ${rxCount}` +
    (ctx ? ` | audio ${ctx.state}, dropouts ${(underFrames / SR).toFixed(2)} s` : ' | audio off');
  updateSel();
}

// ---------------------------------------------------------------- start
let firstStart = false;
(async () => {
  firstStart = !load();
  try {
    banks = await (await fetch('banks/index.json')).json();
    fleet = await (await fetch('banks/fleet.json')).json();
  } catch (e) { console.warn('no banks', e); }
  $('addbank').innerHTML = ['<option value="">organ only</option>']
    .concat(banks.filter(b => !b.spec.includes(':')).map(b => `<option value="${b.file}">${b.spec} ${b.lo}-${b.hi}</option>`)).join('');
  $('addbank').value = banks.find(b => b.spec === 'cello')?.file || '';
  layout();
  showSel();
  await startPanel();
})();
$('save').onclick = () => panel && saveState();
$('loadbtn').onclick = () => $('loadfile').click();
$('loadfile').onchange = e => { if (e.target.files[0]) loadState(e.target.files[0]); e.target.value = ''; };
$('reset').onclick = () => panel && resetState();
