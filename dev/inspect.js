// Paste into the DevTools console on calendar.google.com. Downloads a
// structural dump as gcal-dump.txt. To dump specific tiles (e.g. copies that aren't
// merging), set a search term first:   window.GCM_FIND = 'Short Cut'
(() => {
  const ATTR = 'data-eventid';
  const find = (window.GCM_FIND || '').toLowerCase();
  const tiles = [...document.querySelectorAll(`[${ATTR}]`)]
    .filter((e) => !e.closest('[role="dialog"]') && !(e.parentElement && e.parentElement.closest(`[${ATTR}]`)));
  const decode = (v) => { try { let s = v.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return atob(s); } catch { return '(not base64)'; } };

  // Same logic as content.js titleAndTime().
  const TIME_PART = '\\d{1,2}(?::\\d{2})?\\s*(?:am|pm|a|p)?';
  const TIME_RE = new RegExp(`^${TIME_PART}(?:\\s*(?:–|—|-|to)\\s*${TIME_PART})?$`, 'i');
  const LEADING = new RegExp(`^(${TIME_PART}(?:\\s*(?:–|—|-|to)\\s*${TIME_PART})?)\\s+(.*)$`, 'i');
  const whyHidden = (el, tile) => {
    for (let p = el; p && p !== tile.parentElement; p = p.parentElement) {
      const r = p.getBoundingClientRect(); const cs = getComputedStyle(p);
      if (r.width <= 1 || r.height <= 1) return `size ${r.width}x${r.height} on <${p.tagName.toLowerCase()} class="${p.className}">`;
      if (cs.display === 'none' || cs.visibility === 'hidden') return `display/visibility on <${p.tagName.toLowerCase()} class="${p.className}">`;
      if ((cs.clip && cs.clip !== 'auto') || (cs.clipPath && cs.clipPath !== 'none')) return `clip=${cs.clip} clipPath=${cs.clipPath} on <${p.tagName.toLowerCase()} class="${p.className}">`;
    }
    return '';
  };
  const textReport = (tile) => {
    const lines = []; const parts = [];
    const w = document.createTreeWalker(tile, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const text = n.nodeValue.replace(/\s+/g, ' ').trim(); if (!text) continue;
      const hid = whyHidden(n.parentElement, tile);
      lines.push(`      ${hid ? 'HIDDEN' : 'shown '} ${JSON.stringify(text)}${hid ? '  <- ' + hid : ''}`);
      if (hid) continue;
      for (let part of text.split(/,\s+/)) {
        part = part.replace(/^[\s,·•]+|[\s,·•]+$/g, '');
        if (!part || !/[\p{L}\p{N}]/u.test(part)) continue;
        const lead = part.match(LEADING); if (lead) parts.push(lead[1], lead[2]); else parts.push(part);
      }
    }
    const title = parts.find((p) => !TIME_RE.test(p)) || '';
    const time = parts.filter((p) => TIME_RE.test(p)).join(' ');
    return `    computed title=${JSON.stringify(title)} time=${JSON.stringify(time)}\n    text nodes:\n${lines.join('\n')}`;
  };
  const chain = (el) => { const out = []; for (let p = el, i = 0; p && i < 5; p = p.parentElement, i++) { const cs = getComputedStyle(p); out.push(`${p.tagName.toLowerCase()} role=${p.getAttribute('role')} pos=${cs.position} style="${p.getAttribute('style') || ''}" bg=${cs.backgroundColor}`); } return out.join('\n      '); };
  const describe = (t) => {
    const r = t.getBoundingClientRect();
    const pos = (() => { for (let p = t, i = 0; p && i < 4; p = p.parentElement, i++) if (getComputedStyle(p).position === 'absolute') return p; return null; })();
    const op = pos && pos.offsetParent;
    return `--- ${decode(t.getAttribute(ATTR))}  data-gcm=${t.getAttribute('data-gcm')}\n` +
      `    rect top=${r.top.toFixed(1)} left=${r.left.toFixed(1)} w=${r.width.toFixed(1)} h=${r.height.toFixed(1)}\n` +
      `    offsetParent=${op ? `<${op.tagName.toLowerCase()} role=${op.getAttribute('role')} class="${op.className}">` : '(none)'}\n` +
      `${textReport(t)}\n    chain:\n      ${chain(t)}\n    html: ${t.outerHTML.slice(0, 4000)}`;
  };

  const byId = {};
  tiles.forEach((t) => { const id = decode(t.getAttribute(ATTR)).split(' ')[0]; (byId[id] = byId[id] || []).push(t); });
  const dups = Object.values(byId).filter((a) => a.length > 1).flat();
  const found = find ? tiles.filter((t) => t.textContent.toLowerCase().includes(find)) : [];
  const dlg = document.getElementById('xDetDlg') || [...document.querySelectorAll('[role="dialog"]')].pop();
  const cbs = [...document.querySelectorAll('input[type="checkbox"][aria-label]')].slice(0, 6).map((c) => (c.closest('li,[role="listitem"]') || c.parentElement).outerHTML.slice(0, 1500));
  const text = [
    `extension version on page: ${document.documentElement.getAttribute('data-gcm-version') || '(none — old or no content script)'}`,
    `merged tiles: ${document.querySelectorAll('[data-gcm="kept"]').length} kept, ${document.querySelectorAll('[data-gcm="hidden"]').length} hidden`,
    `tiles: ${tiles.length}, same-ID duplicate tiles: ${dups.length}, matching "${find}": ${found.length}`,
    ...(find ? found : dups.slice(0, 6)).map(describe),
    `--- dialog: ${dlg ? dlg.outerHTML.slice(0, 8000) : '(none open)'}`,
    `--- sidebar items:\n${cbs.join('\n\n')}`,
  ].join('\n\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = 'gcal-dump.txt';
  document.body.append(a); a.click(); a.parentNode.removeChild(a);
  console.log(`Downloaded gcal-dump.txt: ${text.length} chars, ${found.length} matching tiles.`);
})();
