const $ = id => document.getElementById(id);
const video = $('v'), cv = $('c'), ctx = cv.getContext('2d'), statusEl = $('status'), dbg = $('dbg');

$('invert').checked = localStorage.getItem('hm_invert') === '1';
$('gain').value = localStorage.getItem('hm_gain') || '3';
$('invert').onchange = () => localStorage.setItem('hm_invert', $('invert').checked ? '1' : '0');
$('gain').onchange = () => localStorage.setItem('hm_gain', $('gain').value);

let lastSent = '-';
const send = m => {
  if (['nav', 'tab', 'zoom', 'click'].includes(m.kind)) lastSent = m.kind + (m.dir ? ' ' + m.dir : '') + (m.factor ? ' ' + m.factor.toFixed(2) : '');
  try { chrome.runtime.sendMessage({ target: 'page', ...m }).catch(() => {}); } catch (e) {}
};

// test buttons: check the message pipeline without gestures
const TESTS = {
  back: { kind: 'nav', dir: 'back' }, forward: { kind: 'nav', dir: 'forward' },
  tabL: { kind: 'tab', dir: 'left' }, tabR: { kind: 'tab', dir: 'right' },
  zin: { kind: 'zoom', factor: 1.2 }, zout: { kind: 'zoom', factor: 0.83 }
};
document.querySelectorAll('[data-t]').forEach(b => b.onclick = () => send(TESTS[b.dataset.t]));

let cx = 0.5, cy = 0.5;
const hist = [];
const pinchSt = [false, false];
let rawMode = 'idle', stableMode = 'idle', modeCount = 0;
let lastY = null, lostFrames = 0, hidden = true;
let swipeBuf = [], lastSwipe = 0;
let zoomCount = 0, zoomMiss = 0, zoomRef = null;

const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const ext = (l, tip, pip) => d(l[tip], l[0]) > d(l[pip], l[0]) * 1.1;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function classify(l, i) {
  const size = d(l[0], l[9]);
  const f = [ext(l, 8, 6), ext(l, 12, 10), ext(l, 16, 14), ext(l, 20, 18)];
  const [idx, mid, rng, pky] = f;
  const ratio = d(l[4], l[8]) / size;
  pinchSt[i] = pinchSt[i] ? ratio < 0.45 : ratio < 0.28;
  const pinch = pinchSt[i];
  const others = (mid ? 1 : 0) + (rng ? 1 : 0) + (pky ? 1 : 0);
  let mode = 'idle';
  if (pinch) mode = others >= 2 ? 'ok' : 'click';
  else if (idx && mid && rng) mode = 'palm';
  else if (pky && !idx && !mid && !rng) mode = 'pinky';
  else if (idx && mid && !rng && !pky) mode = 'two';
  else if (idx && !mid && !rng && !pky) mode = 'point';
  return { mode, f, ratio, size };
}

const LABELS = {
  point: 'Pointing', click: 'Click', ok: 'Scroll (👌)', two: 'Scroll (2 fingers)',
  palm: 'Open palm: swipe = back/forward', pinky: 'Pinky: swipe = switch tab',
  idle: 'Hand idle', zoom: 'Zoom (two 👌)'
};

function onResults(res) {
  ctx.clearRect(0, 0, cv.width, cv.height);
  const hands = res.multiHandLandmarks || [];
  if (!hands.length || $('pause').checked) {
    if (++lostFrames > 5) {
      stableMode = 'idle'; lastY = null; swipeBuf = []; zoomRef = null; zoomCount = 0;
      statusEl.textContent = $('pause').checked ? 'Paused' : 'No hand';
      dbg.textContent = 'v2 | hands: 0 | last sent: ' + lastSent;
      if (!hidden) { send({ kind: 'hide' }); hidden = true; }
    }
    return;
  }
  lostFrames = 0;
  const now = performance.now();
  ctx.fillStyle = '#4cf';
  hands.forEach(l => l.forEach(p => { ctx.beginPath(); ctx.arc(p.x * cv.width, p.y * cv.height, 4, 0, 7); ctx.fill(); }));

  const l = hands[0];
  const h0 = classify(l, 0);
  const h1 = hands[1] ? classify(hands[1], 1) : null;
  const m = h0.mode;
  dbg.textContent = 'v2 | hands: ' + hands.length + ' | pose: ' + m + (h1 ? ' + ' + h1.mode : '') +
    '\nfingers I M R P: ' + h0.f.map(x => x ? '1' : '0').join(' ') + ' | pinch: ' + h0.ratio.toFixed(2) +
    '\nlast sent: ' + lastSent;

  // ---- two hands both 👌: zoom (apart = in, together = out) ----
  if (h1 && m === 'ok' && h1.mode === 'ok') {
    zoomMiss = 0; zoomCount++;
    if (zoomCount >= 2) {
      const dist = Math.hypot((hands[0][9].x - hands[1][9].x) * 1.33, hands[0][9].y - hands[1][9].y);
      if (zoomRef === null) zoomRef = dist;
      else {
        const r = dist / zoomRef;
        if (Math.abs(r - 1) > 0.05) { send({ kind: 'zoom', factor: r }); zoomRef = dist; }
      }
      stableMode = 'zoom'; lastY = null; swipeBuf = [];
      statusEl.textContent = LABELS.zoom;
      return;
    }
  } else if (++zoomMiss > 4) { zoomCount = 0; zoomRef = null; }

  // ---- debounced single-hand modes ----
  if (m === rawMode) modeCount++; else { rawMode = m; modeCount = 0; }
  const prev = stableMode;
  if (modeCount >= 1) stableMode = rawMode;
  if (stableMode !== prev) lastY = null;
  statusEl.textContent = LABELS[stableMode] || stableMode;

  if (stableMode === 'point') {
    const nx = clamp(((1 - l[8].x) - 0.15) / 0.7, 0, 1);
    const ny = clamp((l[8].y - 0.1) / 0.7, 0, 1);
    cx += (nx - cx) * 0.35; cy += (ny - cy) * 0.35;
    hist.push([cx, cy]); if (hist.length > 6) hist.shift();
    send({ kind: 'cursor', nx: cx, ny: cy }); hidden = false;
  }
  if (stableMode === 'click' && prev !== 'click') {
    const p = hist.length ? hist[0] : [cx, cy];
    cx = p[0]; cy = p[1];
    send({ kind: 'click', nx: cx, ny: cy }); hidden = false;
  }
  if ((stableMode === 'ok' || stableMode === 'two') && hands.length === 1) {
    const y = stableMode === 'ok' ? l[9].y : (l[8].y + l[12].y) / 2;
    if (lastY !== null) {
      let dy = (y - lastY) * parseFloat($('gain').value);
      if ($('invert').checked) dy = -dy;
      send({ kind: 'scroll', dy });
    }
    lastY = y;
  }

  // ---- swipes (use the raw pose each frame, so flicker doesn't break them) ----
  // open palm: right = forward, left = back.  pinky only: right = next tab, left = previous tab.
  swipeBuf.push({ t: now, x: 1 - l[9].x, y: l[9].y, m });
  swipeBuf = swipeBuf.filter(s => now - s.t < 700);
  if ((m === 'palm' || m === 'pinky') && now - lastSwipe > 1000) {
    const mine = swipeBuf.filter(s => s.m === m);
    if (mine.length >= 4 && mine.length >= swipeBuf.length * 0.6) {
      const a = mine[0], b = mine[mine.length - 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const need = Math.max(0.1, h0.size);          // about one palm length
      if (Math.abs(dx) > need && Math.abs(dy) < Math.abs(dx)) {
        if (m === 'palm') send({ kind: 'nav', dir: dx > 0 ? 'forward' : 'back' });
        else send({ kind: 'tab', dir: dx > 0 ? 'right' : 'left' });
        lastSwipe = now; swipeBuf = [];
      }
    }
  }
}

async function start() {
  if (typeof Hands === 'undefined') { statusEl.textContent = 'Missing lib/hands: run the fetch-libs workflow'; return; }
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
    await video.play();
  } catch (e) { statusEl.textContent = 'Camera blocked: allow it, then reopen'; return; }
  statusEl.textContent = 'Loading model...';
  const hands = new Hands({ locateFile: f => 'lib/hands/' + f });
  hands.setOptions({ maxNumHands: 2, modelComplexity: 1, minDetectionConfidence: 0.7, minTrackingConfidence: 0.6 });
  hands.onResults(onResults);
  let busy = false;
  const tick = new Worker('tick-worker.js');
  tick.onmessage = async () => {
    if (busy || video.readyState < 2) return;
    busy = true;
    try { await hands.send({ image: video }); } catch (e) {}
    busy = false;
  };
  statusEl.textContent = 'No hand';
}
start();
