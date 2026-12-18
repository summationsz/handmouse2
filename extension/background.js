// Click the extension icon: open (or focus) the tracker window.
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('tracker.html');
  const wins = await chrome.windows.getAll({ populate: true });
  const existing = wins.find(w => w.tabs && w.tabs.some(t => t.url === url));
  if (existing) { chrome.windows.update(existing.id, { focused: true }); return; }
  chrome.windows.create({ url, type: 'popup', width: 340, height: 360 });
});

// Relay gesture messages from the tracker to the active tab of the last normal window.
let cache = { tab: null, t: 0 };
async function targetTab() {
  const now = Date.now();
  if (cache.tab !== null && now - cache.t < 400) return cache.tab;
  try {
    const w = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    const [tab] = await chrome.tabs.query({ active: true, windowId: w.id });
    cache = { tab: tab ? tab.id : null, t: now };
  } catch (e) { cache = { tab: null, t: now }; }
  return cache.tab;
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.target === 'bg' && msg.kind === 'zoom' && sender.tab) {
    const id = sender.tab.id;
    chrome.tabs.getZoom(id).then(z => chrome.tabs.setZoom(id, Math.min(5, Math.max(0.25, z * msg.factor)))).catch(() => {});
    return;
  }
  if (!msg || msg.target !== 'page') return;
  targetTab().then(id => {
    if (id !== null) chrome.tabs.sendMessage(id, msg, { frameId: 0 }).catch(() => {});
  });
});
