// Calendar Merge — collapses copies of the same event on different calendars
// into one split-color tile, and adds calendar tabs to the event popup.
//
// How duplicates are found: every event tile carries data-eventid, which is
// base64("<eventId> <shortCalendarId>"), e.g. "4q7example… you@m". Copies of
// one invite share <eventId>, so tiles with the same eventId in the same
// layout container are the same event on different calendars.
//
// Each pass (debounced on DOM changes) first undoes everything we did, then
// re-applies it against Google's current layout. Our own writes happen with
// the observer disconnected so they never trigger another pass.

(() => {
  'use strict';

  const ATTR = 'data-eventid';
  const CAL_SUFFIX = { m: 'gmail.com', g: 'group.calendar.google.com' };

  const settings = { enabled: true, debug: false };
  const touched = new Map();   // element -> [{ prop, orig, origPri, applied }]
  let keptInfo = new Map();    // kept tile element -> group info (rebuilt every pass)
  let learnedNames = {};       // full calendar id -> display name (persisted)
  let session = null;          // open popup state for a merged event
  let synthetic = false;       // true while we dispatch our own clicks
  let scheduled = false;
  let observer = null;

  const log = (...a) => settings.debug && console.log('[calendar-merge]', ...a);

  // ---------- helpers ----------

  function decodeEid(value) {
    try {
      let s = value.replace(/-/g, '+').replace(/_/g, '/');
      while (s.length % 4) s += '=';
      const d = atob(s);
      const sp = d.indexOf(' ');
      if (sp > 0 && /^[\x21-\x7e ]+$/.test(d)) {
        return { id: d.slice(0, sp), cal: expandCal(d.slice(sp + 1).trim()) };
      }
    } catch { /* not base64 */ }
    return null;
  }

  function expandCal(short) {
    const m = short.match(/^(.*)@([a-z])$/);
    return m && CAL_SUFFIX[m[2]] ? `${m[1]}@${CAL_SUFFIX[m[2]]}` : short;
  }

  function parseRgb(str) {
    const m = str && str.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }

  const rgbKey = (c) => `${c.r},${c.g},${c.b}`;
  const rgbDist = (a, b) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
  const rgbCss = (c, a = 1) => `rgba(${c.r}, ${c.g}, ${c.b}, ${a})`;

  function visible(el) {
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== 'hidden';
  }

  // Background color showing behind an element (first opaque ancestor).
  function backdropOf(el) {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const c = parseRgb(getComputedStyle(p).backgroundColor);
      if (c && c.a > 0.5) return c;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }

  // ---------- reversible style writes ----------

  function setStyle(el, prop, value) {
    let list = touched.get(el);
    if (!list) touched.set(el, (list = []));
    let rec = list.find((r) => r.prop === prop);
    if (!rec) {
      rec = { prop, orig: el.style.getPropertyValue(prop), origPri: el.style.getPropertyPriority(prop) };
      list.push(rec);
    }
    el.style.setProperty(prop, value, 'important');
    rec.applied = el.style.getPropertyValue(prop); // normalized form, for comparison on restore
  }

  function mark(el, value) {
    if (!touched.has(el)) touched.set(el, []);
    el.setAttribute('data-gcm', value);
  }

  function restoreAll() {
    for (const [el, list] of touched) {
      for (const r of list) {
        // If Google rewrote the property since, leave its new value alone.
        if (el.style.getPropertyValue(r.prop) !== r.applied) continue;
        if (r.orig) el.style.setProperty(r.prop, r.orig, r.origPri);
        else el.style.removeProperty(r.prop);
      }
      el.removeAttribute('data-gcm');
    }
    touched.clear();
    keptInfo = new Map();
  }

  // ---------- reading tiles ----------

  function readTiles() {
    const out = [];
    for (const el of document.querySelectorAll(`[${ATTR}]`)) {
      if (el.closest('[role="dialog"]')) continue;
      if (el.parentElement && el.parentElement.closest(`[${ATTR}]`)) continue; // nested; use outermost
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;
      const value = el.getAttribute(ATTR);
      const d = decodeEid(value);
      out.push({ el, value, id: d ? d.id : value, cal: d ? d.cal : null, rect });
    }
    return out;
  }

  // The element Google positions absolutely (the tile or a close ancestor).
  function positionedOf(el) {
    for (let p = el, i = 0; p && i < 4; p = p.parentElement, i++) {
      // Never climb to something that holds other tiles (e.g. a day column).
      if (p !== el && p.querySelectorAll(`[${ATTR}]`).length > el.querySelectorAll(`[${ATTR}]`).length + 1) return null;
      if (getComputedStyle(p).position === 'absolute') return p;
    }
    return null;
  }

  // Which element paints the tile's color, and what color it is.
  function colorOf(el) {
    const backdrop = backdropOf(el);
    let best = null;
    let bestArea = 0;
    const candidates = [el, ...Array.from(el.querySelectorAll('*')).slice(0, 40)];
    for (const c of candidates) {
      const bg = parseRgb(getComputedStyle(c).backgroundColor);
      if (!bg || bg.a < 0.5 || rgbDist(bg, backdrop) < 12) continue;
      const r = c.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea) { best = { el: c, color: bg, outlined: false }; bestArea = area; }
    }
    if (best) return best;
    // Outlined tile (not yet RSVP'd, etc.): use the border color.
    for (const c of candidates) {
      const cs = getComputedStyle(c);
      const bc = parseRgb(cs.borderLeftColor);
      if (parseFloat(cs.borderLeftWidth) >= 1 && bc && bc.a > 0.5 && rgbDist(bc, backdrop) >= 12) {
        return { el, color: bc, outlined: true };
      }
    }
    return { el, color: { r: 128, g: 128, b: 128, a: 1 }, outlined: false };
  }

  // ---------- merging ----------

  const containerIds = new WeakMap();
  let nextContainerId = 1;
  function containerKey(el) {
    if (!el) return 0;
    if (!containerIds.has(el)) containerIds.set(el, nextContainerId++);
    return containerIds.get(el);
  }

  function gradient(colors, outlined) {
    const n = colors.length;
    const stops = colors.map((c, i) => {
      const css = rgbCss(c, outlined ? 0.3 : 1);
      return `${css} ${((i * 100) / n).toFixed(2)}% ${(((i + 1) * 100) / n).toFixed(2)}%`;
    });
    return `linear-gradient(110deg, ${stops.join(', ')})`;
  }

  function mergeTiles() {
    const groups = new Map();
    for (const t of readTiles()) {
      t.pos = positionedOf(t.el);
      t.container = t.pos ? t.pos.offsetParent : t.el.parentElement;
      const key = `${t.id}|${containerKey(t.container)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }

    let mergedCount = 0;
    for (const raw of groups.values()) {
      if (raw.length < 2) continue;

      // One tile per calendar.
      const seen = new Set();
      const g = raw.filter((t, i) => {
        t.cal = t.cal || `copy ${i + 1}`;
        if (seen.has(t.cal)) return false;
        seen.add(t.cal);
        return true;
      });
      if (g.length < 2) continue;

      const sideBySide = g.every((t) => Math.abs(t.rect.top - g[0].rect.top) < 3);
      g.sort(sideBySide ? (a, b) => a.rect.left - b.rect.left : (a, b) => a.rect.top - b.rect.top);
      for (const t of g) t.paint = colorOf(t.el);

      const kept = g[0];
      const rest = g.slice(1);

      // Widen the kept tile across the run of duplicates directly to its right.
      if (sideBySide && kept.pos && kept.pos.offsetParent) {
        let right = kept.pos.getBoundingClientRect().right;
        for (const t of rest) {
          if (!t.pos) break;
          const r = t.pos.getBoundingClientRect();
          if (r.left - right > 6) break; // something else sits between them
          right = Math.max(right, r.right);
        }
        const parent = kept.pos.offsetParent;
        const pr = parent.getBoundingClientRect();
        const kr = kept.pos.getBoundingClientRect();
        if (right > kr.right + 1 && parent.clientWidth > 0) {
          if (kept.pos.style.right && !kept.pos.style.width) {
            setStyle(kept.pos, 'right', `${(((pr.right - right) / parent.clientWidth) * 100).toFixed(4)}%`);
          } else {
            setStyle(kept.pos, 'width', `${(((right - kr.left) / parent.clientWidth) * 100).toFixed(4)}%`);
          }
        }
      }

      for (const t of rest) {
        const target = t.pos || t.el;
        if (t.pos) {
          setStyle(target, 'visibility', 'hidden');
          setStyle(target, 'pointer-events', 'none');
        } else {
          setStyle(target, 'display', 'none');
        }
        mark(t.el, 'hidden');
      }

      const allOutlined = g.every((t) => t.paint.outlined);
      setStyle(kept.paint.el, 'background-image', gradient(g.map((t) => t.paint.color), allOutlined));
      if (!allOutlined) setStyle(kept.paint.el, 'background-color', 'transparent');
      mark(kept.el, 'kept');

      keptInfo.set(kept.el, {
        members: g.map((t) => ({ cal: t.cal, value: t.value, color: t.paint.color })),
        keptCal: kept.cal,
      });
      mergedCount++;
    }
    if (mergedCount) log(`merged ${mergedCount} event(s)`);
  }

  // ---------- calendar names ----------

  // Sidebar calendar list: checkbox aria-label is the calendar name; the
  // checkbox is drawn in the calendar's color.
  function sidebarCalendars() {
    const list = [];
    for (const cb of document.querySelectorAll('input[type="checkbox"][aria-label]')) {
      if (cb.closest(`[${ATTR}], [role="dialog"]`)) continue;
      const name = cb.getAttribute('aria-label').trim();
      if (!name) continue;
      const item = cb.closest('li, [role="listitem"]') || cb.parentElement;
      if (!item) continue;
      let color = null;
      for (const c of [cb.parentElement, ...item.querySelectorAll('*')]) {
        if (!c) continue;
        const cs = getComputedStyle(c);
        const bg = parseRgb(cs.backgroundColor);
        if (bg && bg.a > 0.5 && rgbDist(bg, backdropOf(c)) > 24) { color = bg; break; }
        const bc = parseRgb(cs.borderTopColor);
        if (parseFloat(cs.borderTopWidth) >= 2 && bc && bc.a > 0.5) { color = bc; break; }
      }
      list.push({ name, color });
    }
    return list;
  }

  function nameFor(member, sidebar) {
    if (learnedNames[member.cal]) return learnedNames[member.cal];
    const exact = sidebar.find((s) => s.name === member.cal);
    if (exact) return exact.name;
    let best = null;
    for (const s of sidebar) {
      if (!s.color) continue;
      const d = rgbDist(s.color, member.color);
      if (d < 30 && (!best || d < best.d)) best = { name: s.name, d };
    }
    if (best) return best.name;
    return member.cal.endsWith('@group.calendar.google.com') ? 'Shared calendar' : member.cal;
  }

  // The popup names the event's calendar; once we spot a known calendar name
  // in it, remember it for that calendar id.
  function learnNameFromDialog(dlg, cal, sidebar) {
    if (!cal || learnedNames[cal]) return;
    const names = new Set(sidebar.map((s) => s.name));
    const walker = document.createTreeWalker(dlg, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.parentElement && n.parentElement.closest('.gcm-tabs')) continue;
      const text = n.nodeValue.trim();
      if (text && names.has(text)) {
        learnedNames[cal] = text;
        chrome.storage.local.set({ names: learnedNames });
        log('learned name', cal, '→', text);
        return;
      }
    }
  }

  // ---------- popup tabs ----------

  function findDialog() {
    const byId = document.getElementById('xDetDlg');
    if (byId && visible(byId)) return byId;
    const all = Array.from(document.querySelectorAll('[role="dialog"]')).filter(visible);
    return all[all.length - 1] || null;
  }

  function syncDialog() {
    const dlg = findDialog();
    const now = Date.now();

    if (session && !dlg) {
      const grace = session.sawDialog ? 1500 : 2500;
      if (now - Math.max(session.startedAt, session.switchedAt || 0) > grace) session = null;
    }

    for (const old of document.querySelectorAll('.gcm-tabs')) {
      if (!session || !dlg || !dlg.contains(old)) old.remove();
    }
    if (!session || !dlg) return;
    session.sawDialog = true;

    const sidebar = sidebarCalendars();
    learnNameFromDialog(dlg, session.active, sidebar);

    const existing = dlg.querySelector('.gcm-tabs');
    const signature = session.active + '|' + session.members.map((m) => nameFor(m, sidebar)).join('|');
    if (existing && existing.dataset.sig === signature) return;
    if (existing) existing.remove();

    const bar = document.createElement('div');
    bar.className = 'gcm-tabs';
    bar.setAttribute('role', 'tablist');
    bar.dataset.sig = signature;
    for (const m of session.members) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gcm-tab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(m.cal === session.active));
      const name = nameFor(m, sidebar);
      btn.title = `${name} (${m.cal})`;
      const dot = document.createElement('span');
      dot.className = 'gcm-dot';
      dot.style.background = rgbCss(m.color);
      btn.append(dot, document.createTextNode(name));
      for (const type of ['mousedown', 'pointerdown', 'mouseup', 'pointerup']) {
        btn.addEventListener(type, (e) => e.stopPropagation());
      }
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        switchTo(m);
      });
      bar.append(btn);
    }
    dlg.prepend(bar);
  }

  function switchTo(member) {
    if (!session || member.cal === session.active) return;
    const el = Array.from(document.querySelectorAll(`[${ATTR}="${CSS.escape(member.value)}"]`))
      .find((e) => !e.closest('[role="dialog"]'));
    if (!el) return;
    session.active = member.cal;
    session.switchedAt = Date.now();

    // Tiles hidden with display:none have no position to anchor the popup to.
    if (el.getBoundingClientRect().width === 0) {
      for (let p = el, i = 0; p && i < 4; p = p.parentElement, i++) p.style.removeProperty('display');
    }
    synthClick(el);
    schedule();
  }

  function synthClick(el) {
    const r = el.getBoundingClientRect();
    const base = {
      bubbles: true, cancelable: true, composed: true, view: window, button: 0,
      clientX: r.left + Math.min(r.width / 2, 20), clientY: r.top + Math.min(r.height / 2, 10),
    };
    const ptr = { ...base, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    synthetic = true;
    try {
      el.dispatchEvent(new PointerEvent('pointerdown', ptr));
      el.dispatchEvent(new MouseEvent('mousedown', base));
      el.dispatchEvent(new PointerEvent('pointerup', ptr));
      el.dispatchEvent(new MouseEvent('mouseup', base));
      el.dispatchEvent(new MouseEvent('click', base));
    } finally {
      synthetic = false;
    }
  }

  function startSessionFrom(target) {
    if (synthetic || !(target instanceof Element)) return;
    if (target.closest('.gcm-tabs')) return;
    const kept = target.closest('[data-gcm="kept"]');
    const info = kept && keptInfo.get(kept);
    if (info) {
      session = { members: info.members, active: info.keptCal, startedAt: Date.now(), sawDialog: false };
    } else if (!target.closest('[role="dialog"]')) {
      session = null;
    }
    schedule();
  }

  document.addEventListener('click', (e) => startSessionFrom(e.target), true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') startSessionFrom(e.target);
  }, true);

  // ---------- main loop ----------

  function observe() {
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', ATTR],
    });
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(pass);
  }

  function pass() {
    scheduled = false;
    observer.disconnect();
    try {
      restoreAll();
      if (settings.enabled) mergeTiles();
      syncDialog();
    } catch (err) {
      console.error('[calendar-merge]', err);
    } finally {
      observer.takeRecords();
      observe();
    }
  }

  async function start() {
    const s = await chrome.storage.sync.get(['enabled', 'debug']);
    settings.enabled = s.enabled !== false;
    settings.debug = !!s.debug;
    learnedNames = (await chrome.storage.local.get('names')).names || {};

    chrome.storage.onChanged.addListener((changes) => {
      if (changes.enabled) settings.enabled = changes.enabled.newValue !== false;
      if (changes.debug) settings.debug = !!changes.debug.newValue;
      if (changes.names) learnedNames = changes.names.newValue || {};
      schedule();
    });

    observer = new MutationObserver(schedule);
    window.addEventListener('resize', schedule);
    observe();
    schedule();
    log('started');
  }

  start();
})();
