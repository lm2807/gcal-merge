// Toolbar button toggles merging on/off; the content script listens for the change.

async function refreshBadge() {
  const { enabled = true } = await chrome.storage.sync.get('enabled');
  await chrome.action.setBadgeText({ text: enabled ? '' : 'off' });
  await chrome.action.setBadgeBackgroundColor({ color: '#5f6368' });
  await chrome.action.setTitle({ title: `Calendar Merge: ${enabled ? 'on' : 'off'} (click to toggle)` });
}

chrome.action.onClicked.addListener(async () => {
  const { enabled = true } = await chrome.storage.sync.get('enabled');
  await chrome.storage.sync.set({ enabled: !enabled });
  await refreshBadge();
});

chrome.runtime.onInstalled.addListener(refreshBadge);
chrome.runtime.onStartup.addListener(refreshBadge);
