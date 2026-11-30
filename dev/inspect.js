// Paste into the DevTools console on calendar.google.com (with an event popup
// open, if you want its markup too). Copies a structural dump to the clipboard.
(() => {
  const tiles = [...document.querySelectorAll('[data-eventid]')].filter((e) => !e.closest('[role="dialog"]'));
  const decode = (v) => { try { let s = v.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return atob(s); } catch { return '(not base64)'; } };
  const chain = (el) => { const out = []; for (let p = el, i = 0; p && i < 5; p = p.parentElement, i++) { const cs = getComputedStyle(p); out.push(`${p.tagName.toLowerCase()} role=${p.getAttribute('role')} pos=${cs.position} style="${p.getAttribute('style') || ''}" bg=${cs.backgroundColor}`); } return out.join('\n    '); };
  const dupIds = {};
  tiles.forEach((t) => { const id = decode(t.getAttribute('data-eventid')).split(' ')[0]; (dupIds[id] = dupIds[id] || []).push(t); });
  const dups = Object.values(dupIds).filter((a) => a.length > 1).flat();
  const dlg = document.getElementById('xDetDlg') || [...document.querySelectorAll('[role="dialog"]')].pop();
  const cbs = [...document.querySelectorAll('input[type="checkbox"][aria-label]')].slice(0, 6).map((c) => (c.closest('li,[role="listitem"]') || c.parentElement).outerHTML.slice(0, 1500));
  const text = [
    `tiles: ${tiles.length}, duplicate tiles: ${dups.length}`,
    ...dups.slice(0, 6).map((t) => `--- ${decode(t.getAttribute('data-eventid'))}\n  chain:\n    ${chain(t)}\n  html: ${t.outerHTML.slice(0, 3000)}`),
    `--- dialog: ${dlg ? dlg.outerHTML.slice(0, 8000) : '(none open)'}`,
    `--- sidebar items:\n${cbs.join('\n\n')}`,
  ].join('\n\n');
  copy(text);
  console.log(`Copied ${text.length} chars.`);
})();
