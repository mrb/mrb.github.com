// Walk-through: a spotlight on what to touch next (a page element, or a rectangle
// of the panel's screen in panel pixels) and a card that says why. Steps with
// `tap` move on when that spot of the panel is touched; `until` steps move on
// when the condition holds (checked every frame); the rest have Next.
// Starts on the first visit and from the Help button.
'use strict';
(() => {
  const DONE_KEY = 'grainz-emu-tutorial-done';
  const R = (x0, y0, x1, y1) => ({ x0, y0, x1, y1 });
  // the panel's screen (800 x 480), with 5 groups on the Place view
  const P = {
    groupA: R(86, 14, 154, 54), groupC: R(562, 14, 630, 54), groupsAll: R(80, 8, 792, 404),
    bed: R(80, 408, 150, 472), pulse: R(154, 408, 224, 472), bells: R(228, 408, 298, 472), off: R(524, 408, 594, 472),
    lanes: R(80, 408, 594, 472), go: R(668, 408, 792, 472), mute: R(4, 394, 66, 474),
    railPlace: R(0, 6, 70, 60), railLayers: R(0, 110, 70, 166), rail: R(0, 0, 72, 340),
    tabs: R(80, 6, 792, 64), tabBed: R(80, 6, 197, 64),
    pages: R(88, 70, 450, 112), mod: R(88, 70, 180, 112), osc: R(178, 70, 270, 112), vcf: R(268, 70, 360, 112), vca: R(358, 70, 450, 112),
    sources: R(80, 122, 792, 178), sample: R(316, 122, 432, 178), keys: R(80, 184, 792, 338), oscKnobs: R(440, 350, 792, 470),
    pad: R(80, 122, 504, 474), vcfKnobs: R(508, 122, 792, 470),
    env: R(80, 122, 792, 296), vcaKnobs: R(80, 300, 792, 474),
    modes: R(88, 196, 374, 240), pulseBtn: R(275, 196, 374, 240), rhythm: R(84, 242, 432, 472), melody: R(442, 190, 792, 472),
  };
  const groupMode = (g, m) => {
    const bs = room.boxes.filter(b => b.group === g && b.on);
    return bs.length && bs.filter(b => (live.get(b.id) || {}).mode === m).length >= Math.ceil(bs.length * 0.7);
  };
  const STEPS = [
    { title: 'Welcome to grainz', text: 'This is the whole installation in your browser. On the left is the real touch panel (its firmware, running here). On the right is the room: 25 boxes, each running the real box firmware with its own sound. This tour shows you how to play it.' },
    { el: '#start', title: 'Power the room', text: 'Start the audio. The boxes boot, find the panel, and wait, silent. Every box starts switched off.', until: () => ctx && ctx.state === 'running', skipIf: () => ctx && ctx.state === 'running' },
    { el: '#room-wrap', title: 'The room', text: 'Seen from above. 25 boxes stand in 5 groups of 5, A to E, around the room. Each group holds one box of each sound: cello, vibraphone, flute, kalimba and a tuba bass box. The amber head is you: you hear every box from where it stands. Drag the head to walk around, and scroll over it to turn.' },
    { panel: P.groupsAll, enter: () => panelCmd('view place'), title: 'The panel: Place view', text: 'The Place view is home. Each group is a block of tiles, one tile per box. A tile takes the colour of the layer its box plays in. Right now every box is off.' },
    { panel: P.groupA, tap: P.groupA, title: 'Select group A', text: 'Tap the letter A. That selects all 5 boxes in group A: each tile gets a ring.' },
    { panel: P.bed, tap: P.bed, until: () => groupMode(0, 1), title: 'Send it to Bed', text: 'Each button along the bottom is a layer. Tap Bed: the selected boxes move into it and start a slow organ drone.' },
    { el: '#room-wrap', title: 'Listen', text: 'Group A glows at the top of the room and drones. Drag the listener close to it, then away, and hear the 5 boxes spread out around you.' },
    { panel: P.railLayers, tap: P.railLayers, title: 'Open the layers', text: 'This rail icon opens the Layers screen, where you shape what a layer sounds like.' },
    { panel: P.tabs, title: 'Six layers', text: 'Each tab is a layer: a set of boxes sharing one voice. Bed is selected. Tap a tab to edit another layer; tap the selected tab again to rename it. A * means it differs from its saved preset.' },
    { panel: P.osc, tap: P.osc, title: 'The oscillator', text: 'The voice is laid out like a synth: MOD (rhythm and melody), OSC (sound source), VCF (filter), VCA (envelope). Tap OSC.' },
    { panel: P.sources, tap: P.sample, title: 'Pick an instrument', text: 'Choose what the boxes play: an organ, noise, Sample (each box\'s own sample bank, so group A becomes 5 different instruments; a box\'s samples download the first time it plays them), Piano, Drums or Smear (looped samples). Tap Sample.' },
    { panel: P.keys, title: 'The note pool', text: 'Tap keys to add or remove notes. The layer shares its notes among its boxes: each box keeps one, so a chord spreads around the group. The arrows change octave.' },
    { panel: P.vcf, tap: P.vcf, title: 'The filter', text: 'Tap VCF.' },
    { panel: P.pad, title: 'Shape the tone', text: 'Drag across the pad to move the cutoff, and up for resonance. Evolve lets each box\'s filter wander slowly on its own. Env amount opens the filter on every hit.' },
    { panel: P.vca, tap: P.vca, title: 'The envelope', text: 'Tap VCA.' },
    { panel: P.vcaKnobs, title: 'Level and envelope', text: 'Level sets how loud the layer is. Attack, Decay, Sustain and Release shape every note (0 = automatic). The picture above shows the envelope as the boxes play it.' },
    { panel: P.mod, tap: P.mod, title: 'Rhythm', text: 'Tap MOD.' },
    { panel: P.modes, tap: P.pulseBtn, title: 'From drone to pulse', text: 'Off, Drone (held notes) or Pulse. Tap Pulse: every box now plays a Euclidean rhythm on its own clock.' },
    { panel: P.rhythm, title: 'Play with the rhythm', text: 'Tempo, Steps and Hits make the pattern (Hits spread evenly over Steps). Rotate shifts it, and Gate sets how long each note lasts. On the right, Melody turns the hits into a generated tune that the boxes share out.' },
    { panel: P.railPlace, tap: P.railPlace, title: 'Back to Place', text: 'Tap the top rail icon to return to the Place view.' },
    { panel: P.groupC, tap: P.groupC, title: 'Another group', text: 'Tap C to select group C, on the right of the room.' },
    { panel: P.bells, tap: P.bells, until: () => groupMode(2, 2), title: 'Bells', text: 'Tap Bells. Group C joins the Bells layer, a pulsing voice of its own. Two layers now play against each other across the room.' },
    { panel: P.off, title: 'Off', text: 'To silence a group, select it and tap Off. You can also tap single tiles to build any selection.' },
    { panel: P.go, title: 'Cues and GO', text: 'A cue is a snapshot of which box plays in which layer. Save cues on the Cues screen (rail) and chain them into sequences; GO steps to the next one, with fades if you like. That is how sound moves around the room during a piece.' },
    { panel: P.mute, title: 'MUTE', text: 'Double-tap to mute every box at once. Double-tap again to bring them back.' },
    { el: '#save', box: ['#save', '#help'], title: 'Save your work', text: 'Save downloads the whole state: the room, every box, and the panel\'s layers, groups, cues and sequences. Load brings a saved state back. Reset returns to these 25 boxes. Help starts this tour again. Have fun!' },
  ];

  let i = -1, waitTap = null, enteredAt = 0;
  const spot = document.createElement('div'), card = document.createElement('div');
  spot.id = 'tut-spot';
  card.id = 'tut-card';
  document.body.append(spot, card);

  function rectOf(s) {
    if (s.panel) {
      const r = screen.getBoundingClientRect(), k = r.width / 800;
      return { left: r.left + s.panel.x0 * k, top: r.top + s.panel.y0 * k, width: (s.panel.x1 - s.panel.x0) * k, height: (s.panel.y1 - s.panel.y0) * k };
    }
    const els = (s.box || [s.el]).map(q => document.querySelector(q)).filter(e => e && e.offsetParent !== null);
    if (!els.length) return null;
    const rs = els.map(e => e.getBoundingClientRect());
    const l = Math.min(...rs.map(r => r.left)), t = Math.min(...rs.map(r => r.top));
    return { left: l, top: t, width: Math.max(...rs.map(r => r.right)) - l, height: Math.max(...rs.map(r => r.bottom)) - t };
  }

  function show(n) {
    while (n < STEPS.length && n >= 0 && STEPS[n].skipIf && STEPS[n].skipIf()) n++;
    if (n >= STEPS.length) return finish();
    i = n;
    const s = STEPS[i];
    waitTap = s.tap || null;
    enteredAt = performance.now();
    if (s.enter) s.enter();
    const waits = !!(s.tap || s.until);
    card.innerHTML = `<div class="tut-step">${i + 1} / ${STEPS.length}</div><h3>${s.title}</h3><p>${s.text}</p>
      <div class="tut-btns"><button id="tut-skip">End tour</button><span style="flex:1"></span>
      ${i > 0 ? '<button id="tut-back">Back</button>' : ''}
      <button id="tut-next" class="primary">${waits ? 'Skip step' : i === STEPS.length - 1 ? 'Done' : 'Next'}</button></div>`;
    card.querySelector('#tut-skip').onclick = finish;
    card.querySelector('#tut-next').onclick = () => show(i + 1);
    const back = card.querySelector('#tut-back');
    if (back) back.onclick = () => { let k = i - 1; while (k > 0 && STEPS[k].skipIf && STEPS[k].skipIf()) k--; show(k); };
    spot.classList.toggle('tut-wait', waits);
    spot.style.display = card.style.display = 'block';
    if (s.el || s.panel) (s.panel ? screen : document.querySelector(s.el))?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    place();
  }
  function finish() {
    i = -1;
    spot.style.display = card.style.display = 'none';
    try { localStorage.setItem(DONE_KEY, '1'); } catch (e) {}
  }
  function place() {
    if (i < 0) return;
    const s = STEPS[i], r = rectOf(s), vw = innerWidth, vh = innerHeight, cw = Math.min(360, vw - 24);
    card.style.width = cw + 'px';
    if (!r) {                                          // no target: a dimmed page, the card in the middle
      spot.style.left = vw / 2 + 'px'; spot.style.top = vh / 2 + 'px'; spot.style.width = spot.style.height = '0px';
      card.style.left = (vw - cw) / 2 + 'px'; card.style.top = Math.max(12, vh / 2 - card.offsetHeight / 2) + 'px';
      return;
    }
    const pad = 6;
    spot.style.left = r.left - pad + 'px'; spot.style.top = r.top - pad + 'px';
    spot.style.width = r.width + 2 * pad + 'px'; spot.style.height = r.height + 2 * pad + 'px';
    const ch = card.offsetHeight, gap = 14;
    let x, y;
    if (r.top + r.height + gap + ch < vh) { y = r.top + r.height + pad + gap; x = r.left; }        // below
    else if (r.top - gap - ch > 0) { y = r.top - pad - gap - ch; x = r.left; }                      // above
    else if (r.left + r.width + gap + cw < vw) { x = r.left + r.width + pad + gap; y = r.top; }     // right
    else if (r.left - gap - cw > 0) { x = r.left - pad - gap - cw; y = r.top; }                     // left
    else { x = vw - cw - 12; y = vh - ch - 12; }                                                    // corner, over it
    card.style.left = Math.max(12, Math.min(vw - cw - 12, x)) + 'px';
    card.style.top = Math.max(12, Math.min(vh - ch - 12, y)) + 'px';
  }
  function tick() {
    if (i >= 0) {
      place();
      const s = STEPS[i];
      if (s.until && !s.tap && performance.now() - enteredAt > 300 && s.until()) show(i + 1);
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  // a touch on the panel inside the step's spot: let the panel take it, then go on
  screen.addEventListener('pointerup', e => {
    if (i < 0 || !waitTap) return;
    const r = screen.getBoundingClientRect(), x = (e.clientX - r.left) * 800 / r.width, y = (e.clientY - r.top) * 480 / r.height;
    const t = waitTap;
    if (x < t.x0 || x > t.x1 || y < t.y0 || y > t.y1) return;
    waitTap = null;
    const s = STEPS[i], at = i;
    if (s.until) {                                     // wait (up to 4 s) until it has really happened
      const t0 = performance.now();
      const check = () => { if (i !== at) return; if (s.until() || performance.now() - t0 > 4000) show(at + 1); else setTimeout(check, 100); };
      setTimeout(check, 300);
    } else setTimeout(() => { if (i === at) show(at + 1); }, 350);
  });

  window.tutorialStart = () => show(0);
  $('help').addEventListener('click', () => show(0));
  let first = false;
  try { first = !localStorage.getItem(DONE_KEY); } catch (e) {}
  if (first) setTimeout(() => show(0), 600);
})();
