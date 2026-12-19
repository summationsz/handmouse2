// Click the extension icon: open (or focus) the tracker window.
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('tracker.html');
  const wins = await chrome.windows.getAll({ populate: true });
  const existing = wins.find(w => w.tabs && w.tabs.some(t => t.url === url));
  if (existing) { chrome.windows.update(existing.id, { focused: true }); return; }
  chrome.windows.create({ url, type: 'popup', width: 340, height: 700 });
});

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

const toTab = (id, msg) => chrome.tabs.sendMessage(id, { target: 'page', ...msg }, { frameId: 0 }).catch(() => {});

async function bgZoom(id, factor) {
  try {
    const z = await chrome.tabs.getZoom(id);
    await chrome.tabs.setZoom(id, Math.min(5, Math.max(0.25, z * factor)));
  } catch (e) {}
}

async function switchTab(dir) {
  try {
    const w = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    const tabs = (await chrome.tabs.query({ windowId: w.id })).sort((a, b) => a.index - b.index);
    const i = tabs.findIndex(t => t.active);
    if (i < 0 || tabs.length < 2) return;
    const next = tabs[(i + dir + tabs.length) % tabs.length];
    await chrome.tabs.update(next.id, { active: true });
    cache = { tab: null, t: 0 };
    setTimeout(() => toTab(next.id, { kind: 'toast', text: dir > 0 ? 'Tab →' : '← Tab' }), 150);
  } catch (e) {}
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg) return;
  // zoom fallback coming from a page that ignored ctrl+wheel
  if (msg.target === 'bg' && msg.kind === 'zoom' && sender.tab) { bgZoom(sender.tab.id, msg.factor); return; }
  if (msg.target !== 'page') return;

  if (msg.kind === 'tab') { switchTab(msg.dir === 'right' ? 1 : -1); return; }

  targetTab().then(async id => {
    if (id === null) return;
    if (msg.kind === 'nav') {
      try { if (msg.dir === 'back') await chrome.tabs.goBack(id); else await chrome.tabs.goForward(id); } catch (e) {}
      toTab(id, { kind: 'toast', text: msg.dir === 'back' ? '← Back' : 'Forward →' });
      return;
    }
    if (msg.kind === 'zoom') {
      // try app-level zoom in the page; if no content script there, zoom the tab directly
      chrome.tabs.sendMessage(id, msg, { frameId: 0 }).catch(() => bgZoom(id, msg.factor));
      return;
    }
    toTab(id, msg);
  });
});
