// Every <select> on the page shown as the design system's lane switcher (Melt Composer,
// components/src/chrome/LaneSwitcher.jsx): a pill with a dot, the chosen option and a chevron, which
// opens a popover listing the options; the chosen one carries the --focus wash and rail. Console Caps
// values in place of the component's leftovers (no orange glow, regular weight, warm graphite).
// The <select> stays in the page, hidden, and remains the source of truth: the pages' own code sets
// and reads it as before, and a pick fires its input + change events. Selects added later (pages
// rebuild rows with innerHTML) are picked up by themselves.
//   data-dot="#hex" on a select = its dot's colour (a lane's identity); default --focus.
//   An option inside an <optgroup> shows the group's label on the right (the component's scope tag).
(() => {
  const CHEV = '<svg class="ls-c" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  const SEL = HTMLSelectElement.prototype;
  let pop = null, list = null, openSel = null, hi = -1;

  const text = sel => { const o = sel.options[sel.selectedIndex]; return o ? o.text : ''; };
  function sync(sel) {
    const t = sel._ls; if (!t) return;
    t.querySelector('.ls-l').textContent = text(sel);
    t.disabled = sel.disabled;
    t.title = sel.title || '';
    if (sel.dataset.dot) t.style.setProperty('--ls-dot', sel.dataset.dot); else t.style.removeProperty('--ls-dot');
    if (openSel === sel) fill();
  }

  function enhance(sel) {
    if (sel._ls || sel.multiple || sel.size > 1) return;
    const t = document.createElement('button');
    t.type = 'button'; t.className = 'ls';
    t.setAttribute('aria-haspopup', 'listbox'); t.setAttribute('aria-expanded', 'false');
    const name = sel.getAttribute('aria-label'); if (name) t.setAttribute('aria-label', name);
    if (sel.id) t.dataset.for = sel.id;
    t.innerHTML = '<i class="ls-d"></i><span class="ls-l"></span>' + CHEV;
    sel._ls = t; sel.classList.add('ls-src'); sel.tabIndex = -1; sel.after(t);
    // the page sets .value / .selectedIndex directly: show it
    for (const k of ['value', 'selectedIndex']) {
      const d = Object.getOwnPropertyDescriptor(SEL, k);
      Object.defineProperty(sel, k, { configurable: true, get() { return d.get.call(this); }, set(v) { d.set.call(this, v); sync(this); } });
    }
    new MutationObserver(() => sync(sel)).observe(sel, { childList: true, subtree: true, attributes: true, characterData: true });
    t.addEventListener('click', () => (openSel === sel ? close() : open(sel)));
    t.addEventListener('keydown', e => {
      if (openSel !== sel && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(sel); }
    });
    sync(sel);
  }

  function fill() {
    const sel = openSel, opts = [...sel.options];
    list.innerHTML = opts.map((o, i) => {
      const g = o.parentElement.tagName === 'OPTGROUP' ? o.parentElement.label : '';
      return `<div class="ls-row${i === sel.selectedIndex ? ' on' : ''}${i === hi ? ' hi' : ''}${o.disabled ? ' off' : ''}" role="option" data-i="${i}" aria-selected="${i === sel.selectedIndex}">` +
        `<i class="ls-rail"></i><i class="ls-d"></i><span class="ls-t"></span>${g ? '<span class="ls-s"></span>' : ''}</div>`;
    }).join('');
    list.querySelectorAll('.ls-row').forEach((r, i) => {
      r.querySelector('.ls-t').textContent = opts[i].text;
      const s = r.querySelector('.ls-s'); if (s) s.textContent = opts[i].parentElement.label;
    });
    const dot = sel.dataset.dot; if (dot) pop.style.setProperty('--ls-dot', dot); else pop.style.removeProperty('--ls-dot');
  }

  function place() {
    const r = openSel._ls.getBoundingClientRect(), W = innerWidth, H = innerHeight;
    const w = Math.min(Math.max(r.width + 48, 180), W - 16);
    const left = Math.min(Math.max(8, r.left), W - w - 8);
    pop.style.width = w + 'px'; pop.style.left = left + 'px'; list.style.maxHeight = '';
    const below = H - r.bottom - 26, above = r.top - 26, h = list.scrollHeight;
    const up = h > below && above > below, room = Math.max(80, up ? above : below);
    pop.classList.toggle('up', up);
    list.style.maxHeight = room + 'px';
    pop.style.top = (up ? r.top - 8 - Math.min(h, room) - 10 : r.bottom + 8) + 'px';
    pop.style.setProperty('--ls-caret', Math.min(Math.max(12, r.left - left + 18), w - 24) + 'px');
  }

  function open(sel) {
    close();
    if (sel.disabled) return;
    if (!pop) {
      pop = document.createElement('div'); pop.className = 'ls-pop';
      pop.innerHTML = '<span class="ls-caret"></span><div class="ls-list" role="listbox"></div>';
      list = pop.lastChild;
      pop.addEventListener('mousedown', e => e.preventDefault());   // keep focus on the pill
      pop.addEventListener('click', e => { const r = e.target.closest('.ls-row'); if (r && !r.classList.contains('off')) pick(+r.dataset.i); });
      pop.addEventListener('mousemove', e => { const r = e.target.closest('.ls-row'); if (r && +r.dataset.i !== hi) { hi = +r.dataset.i; mark(); } });
      document.body.appendChild(pop);
    }
    openSel = sel; hi = sel.selectedIndex;
    sel._ls.classList.add('open'); sel._ls.setAttribute('aria-expanded', 'true');
    fill(); pop.hidden = false; place();
    const on = pop.querySelector('.ls-row.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  }

  function close() {
    if (!openSel) return;
    const t = openSel._ls; t.classList.remove('open'); t.setAttribute('aria-expanded', 'false');
    openSel = null; pop.hidden = true;
  }

  function mark() {
    pop.querySelectorAll('.ls-row').forEach(r => r.classList.toggle('hi', +r.dataset.i === hi));
    const h = pop.querySelector('.ls-row.hi'); if (h) h.scrollIntoView({ block: 'nearest' });
  }

  function pick(i) {
    const sel = openSel; close();
    sel._ls.focus();
    if (i === sel.selectedIndex) return;
    sel.selectedIndex = i;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }

  document.addEventListener('keydown', e => {
    if (!openSel) return;
    const n = openSel.options.length, ok = i => !openSel.options[i].disabled;
    const step = d => { let i = hi; for (let k = 0; k < n; k++) { i = (i + d + n) % n; if (ok(i)) { hi = i; mark(); return; } } };
    if (e.key === 'ArrowDown') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
    else if (e.key === 'Home') { e.preventDefault(); hi = -1; step(1); }
    else if (e.key === 'End') { e.preventDefault(); hi = n; step(-1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (hi >= 0 && ok(hi)) pick(hi); }
    else if (e.key === 'Escape') { e.preventDefault(); const t = openSel._ls; close(); t.focus(); }
    else if (e.key === 'Tab') close();
  }, true);
  document.addEventListener('mousedown', e => { if (openSel && !e.target.closest('.ls-pop') && e.target.closest('.ls') !== openSel._ls) close(); }, true);
  addEventListener('resize', close);
  addEventListener('blur', close);
  document.addEventListener('scroll', e => { if (openSel && !(pop && pop.contains(e.target))) close(); }, true);

  function scan(root) {
    if (root.tagName === 'SELECT') enhance(root);
    else if (root.querySelectorAll) root.querySelectorAll('select').forEach(enhance);
  }
  function start() {
    scan(document.body);
    new MutationObserver(ms => {
      for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) scan(n);
      if (openSel && !openSel.isConnected) close();
    }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
