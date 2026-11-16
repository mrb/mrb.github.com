// Box worker: every emulated box is its own instance of build/box.wasm (the real
// amy_box.ino + AMY). Each box renders one 256-frame block per loop(), at 22050 Hz,
// paced by the audio clock (the 'clock' worklet tells us how far playback has got):
// a box stays LEAD frames ahead of what is playing, and its blocks go straight to
// its own 'box-out' worklet node over a MessagePort.
importScripts('build/box.js');

const BLOCK = 256;
const LEAD = 2048;                 // frames rendered ahead of playback (~93 ms)
let wasmModule = null;
let clockFrame = 0;                // playback position (frames), from the clock worklet
let clockAt = 0;                   // performance.now() of that report
let loss = 0;
let under = 0;                     // underrun frames reported by the box-out nodes since the last state                      // radio packet loss 0..1
const banks = new Map();           // file -> Promise<Uint8Array>
const boxes = new Map();           // id -> box

// Banks load lazily: a box boots with only its bank's index (<bank>.head: instrument,
// notes, loops - so it answers the panel's inventory question at once), and the sample
// data is fetched the first time the box plays Sample or Smear. The firmware plays
// straight from the bank memory (as from flash on the box), so the data just lands in
// place under the presets it already made; until then those notes are silent.
const heads = new Map();
function fetchBytes(cache, url) {
  if (!cache.has(url)) cache.set(url, fetch(url).then(r => r.ok ? r.arrayBuffer() : null).then(b => b && new Uint8Array(b)).catch(() => null));
  return cache.get(url);
}
const bankHead = file => file ? fetchBytes(heads, 'banks/' + file.replace(/\.bin$/, '.head')) : Promise.resolve(null);
const bankBytes = file => file ? fetchBytes(banks, 'banks/' + file) : Promise.resolve(null);
function wantBank(b) {             // in the pump: a box on Sample (2) / Smear (6) whose data isn't there yet
  if (b.bankState || !b.bank || !b.M) return;
  const src = b.M._box_src();
  if (src !== 2 && src !== 6) return;
  b.bankState = 'loading';
  const gen = b.gen;
  bankBytes(b.bank).then(bytes => {
    if (gen !== b.gen || !b.M || !bytes) { if (gen === b.gen) b.bankState = null; return; }
    b.M.HEAPU8.set(bytes.subarray(0, Math.min(bytes.length, 0xF0000)), b.M._box_bank());
    b.bankState = 'loaded';
    postMessage({ t: 'bank', id: b.id, kb: bytes.length >> 10 });
  });
}

function str(M, s) {
  const n = M.lengthBytesUTF8(s) + 1, p = M._malloc(n);
  M.stringToUTF8(s, p, n);
  return p;
}

// Instances: each box keeps one for as long as it's in the room; a reboot or power
// cycle puts that instance's memory back to how a fresh one starts (one snapshot,
// shared: every fresh instance is identical until box_boot). Making a new instance
// per reboot ran Chrome out of wasm memory after a few dozen power cycles.
let SNAP = null, SP0 = 0;
const pool = [];                   // instances of removed boxes, ready to reuse
async function newInstance() {
  const holder = { box: null };
  const M = await BoxModule({
    instantiateWasm(imports, done) {
      WebAssembly.instantiate(wasmModule, imports).then(inst => done(inst, wasmModule));
      return {};
    },
    onPrint: s => { const b = holder.box; if (b) say(b, s); },
    onSend: text => {
      const b = holder.box;
      if (!b) return false;
      if (Math.random() < loss) return true;          // lost on the way (the box doesn't know)
      postMessage({ t: 'tx', id: b.id, text });
      return true;
    },
  });
  if (!SNAP) { SNAP = M.HEAPU8.slice(); SP0 = M.stackSave(); }
  return { M, holder };
}
function freshen(inst) {
  inst.M.HEAPU8.fill(0, SNAP.length);
  inst.M.HEAPU8.set(SNAP);
  inst.M.stackRestore(SP0);
}
function say(b, s) {
  b.con += s;
  if (b.con.length > 20000) b.con = b.con.slice(-16000);
  postMessage({ t: 'con', id: b.id, s });
}

async function boot(b, soft) {
  const gen = ++b.gen;
  b.M = null;
  b.rxq = [];
  b.bankState = null;
  const bank = await bankHead(b.bank);
  if (!b.inst) {
    const inst = pool.pop() || await newInstance();
    if (gen !== b.gen || !boxes.has(b.id)) { pool.push(inst); return; }   // removed / rebooted meanwhile
    b.inst = inst;
  }
  if (gen !== b.gen) return;
  const { M, holder } = b.inst;
  holder.box = b;
  freshen(b.inst);
  if (bank) M.HEAPU8.set(bank.subarray(0, Math.min(bank.length, 0xF0000)), M._box_bank());
  const pid = str(M, b.id), pk = str(M, b.kind);
  try { M._box_boot(pid, pk, (Math.random() * 4294967295) >>> 0 || 1, soft ? 1 : 0); }
  catch (e) { if (e === 'box-restart') return reboot(b); throw e; }
  b.M = M;
  b.frames = 0;
  b.startFrame = clockFrame + LEAD;                  // its audio starts this far ahead of playback
  b.port.postMessage({ t: 'start', at: b.startFrame });
}

function reboot(b) {
  postMessage({ t: 'con', id: b.id, s: '\n--- restart ---\n' });
  setTimeout(() => boot(b, true), 300);
}

function nowFrame() {               // playback position, extrapolated from the last clock report
  return clockFrame + (performance.now() - clockAt) * 22.05;
}

function pump() {
  const target = nowFrame() + LEAD;
  for (const b of boxes.values()) {
    if (!b.M || !b.on) continue;
    const M = b.M;
    wantBank(b);
    let n = 0;
    while (b.startFrame + b.frames < target && n < 24) {
      for (const t of b.rxq.splice(0)) { const p = str(M, t); M._box_rx(p); M._free(p); }
      for (const l of b.cin.splice(0)) { const p = str(M, l); M._box_console(p); M._free(p); }
      let ptr;
      try { ptr = M._box_step() >> 1; }
      catch (e) { if (e === 'box-restart') { b.M = null; reboot(b); break; } throw e; }
      const blk = new Float32Array(BLOCK);
      for (let i = 0; i < BLOCK; i++) blk[i] = M.HEAP16[ptr + i] / 32768;
      b.port.postMessage({ t: 'blk', at: b.startFrame + b.frames, d: blk }, [blk.buffer]);
      b.frames += BLOCK;
      n++;
    }
    if (n && b.startFrame + b.frames < nowFrame()) b.frames = Math.ceil((nowFrame() - b.startFrame) / BLOCK) * BLOCK;  // fell behind: skip, don't burst
  }
}

let lastState = 0;
function states() {
  const now = performance.now();
  if (now - lastState < 60) return;
  lastState = now;
  const s = [];
  for (const b of boxes.values())
    s.push([b.id, b.M ? b.M._box_led() : -1, b.M ? b.M._box_mode() : -1, b.M ? b.M._box_src() : -1]);
  postMessage({ t: 'state', s, under });
  under = 0;
}

onmessage = async e => {
  const m = e.data;
  switch (m.t) {
    case 'init':
      wasmModule = await WebAssembly.compileStreaming(fetch('build/box.wasm'));
      m.clock.onmessage = c => { clockFrame = c.data; clockAt = performance.now(); };
      setInterval(() => { pump(); states(); }, 8);
      postMessage({ t: 'ready' });
      break;
    case 'add': {
      const b = { id: m.id, kind: m.kind, bank: m.bank, port: m.port, on: m.on, gen: 0, M: null, rxq: [], cin: [], con: '', frames: 0 };
      m.port.onmessage = u => { under += u.data; };
      boxes.set(m.id, b);
      if (b.on) boot(b, false);
      break;
    }
    case 'remove': {
      const b = boxes.get(m.id);
      if (b) {
        b.gen++; b.M = null; b.port.close(); boxes.delete(m.id);
        if (b.inst) { b.inst.holder.box = null; pool.push(b.inst); b.inst = null; }
      }
      break;
    }
    case 'power': {
      const b = boxes.get(m.id);
      if (!b || b.on === m.on) break;
      b.on = m.on;
      b.gen++;
      b.M = null;
      b.port.postMessage({ t: 'stop' });
      if (b.inst) b.inst.holder.box = null;          // off: it says nothing (its instance waits)
      if (m.on) { b.con += '\n--- power on ---\n'; boot(b, false); }
      break;
    }
    case 'rx':                                         // a panel broadcast: every box that's on may hear it
      for (const b of boxes.values())
        if (b.M && Math.random() >= loss) b.rxq.push(m.text);
      break;
    case 'console': {
      const b = boxes.get(m.id);
      if (b) b.cin.push(m.line);
      break;
    }
    case 'loss':
      loss = m.v;
      break;
  }
};
