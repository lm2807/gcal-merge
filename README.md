# Calendar Merge

Chrome extension for Google Calendar. When the same event appears on several of
your calendars (e.g. an invite on both your personal calendar and a family
calendar), it shows one tile split diagonally into each calendar's color. Click
it and the event popup gets a tab per calendar to switch between the copies.

## Install

1. `chrome://extensions` → turn on **Developer mode**
2. **Load unpacked** → pick this folder
3. Reload Google Calendar

Click the toolbar icon to turn merging off/on (badge shows `off`).

## How it works

- Every event tile has `data-eventid` = base64(`<eventId> <shortCalendarId>`),
  e.g. `4q7example2eventid9abcdefgh you@m` (`@m` = gmail.com,
  `@g` = group.calendar.google.com). Copies of one invite share the event ID,
  so tiles with the same ID in the same layout container are duplicates.
- Duplicates are hidden (kept in layout so the popup can still anchor to them),
  the leftmost tile is widened over the run of duplicates beside it, and its
  background becomes a hard-stop gradient of the calendars' colors.
- Each pass undoes all changes and re-applies them, triggered by DOM changes
  (debounced to one per frame), with the observer paused during our own writes.
- Tab names come from the sidebar calendar list (matched by color), then from
  the popup itself once seen; learned names are kept in `chrome.storage.local`.
- Switching tabs dispatches a click on the hidden duplicate, so the popup is
  Google's real one for that calendar's copy.

- Copies made with "Copy to…" get a new event ID, so as a fallback, single
  tiles from different calendars merge when they sit in the same day/row, show
  the same visible title and time text, and occupy the same slot (same top and
  height, or same left and width). Screen-reader-only text is ignored because
  it names the calendar. Turn this off with `chrome.storage.sync.set({matchCopies: false})`.

## Debugging

- `chrome.storage.sync.set({debug: true})` from the extension's service worker
  console enables `[calendar-merge]` logs in the Calendar tab.
- `dev/inspect.js`: paste into the Calendar DevTools console to copy a dump of
  duplicate tiles, the open popup and sidebar markup to the clipboard.

## License

[MIT](LICENSE).
