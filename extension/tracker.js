const $ = id => document.getElementById(id);
const video = $('v'), cv = $('c'), ctx = cv.getContext('2d'), statusEl = $('status');

// settings (persisted)
$('invert').checked = localStorage.getItem('hm_invert') === '1';
$('gain').value = localStorage.getItem('hm_gain') || '3';
$('invert').onchange = () => localStorage.setItem('hm_invert', $('invert').checked ? '1' : '0');
$('gain').onchange = () => localStorage.setItem('hm_gain', $('gain').value);

const send = m => { try { chrome.runtime.sendMessage({ target: 'page', ...m }).catch(() => {}); } catch (e) {} };

let cx = 0.5, cy = 0.5;                 // normalized cursor (0..1)
const hist = [];
let pinchState = false, rawMode = 'idle', stableMode = 'idle', modeCount = 0;
let lastY = null, lostFrames = 0, hidden = true;

const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const ext = (l, tip, pip) => d(l[tip], l[0]) > d(l[pip], l[0]) * 1.1;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function classify(l) {
  const size = d(l[0], l[9]);
  const idx = ext(l, 8, 6), mid = ext(l, 12, 10), rng = ext(l, 16, 14), pky = ext(l, 20, 18);
  const ratio = d(l[4], l[8]) / size;
  pinchState = pinchState ? ratio < 0.45 : ratio < 0.28;
  if (pinchState && mid && rng && pky) return 'ok';
  if (pinchState && !mid && !rng && !pky) return 'click';
  if (!pinchState && idx && mid && !rng && !pky) return 'two';
  if (!pinchState && idx && !mid && !rng && !pky) return 'point';
  return 'idle';
}

const LABELS = { point: 'Pointing', click: 'Click', ok: 'Scroll (👌)', two: 'Scroll (2 fingers)', idle: 'Hand idle' };

function onResults(res) {
  ctx.clearRect(0, 0, cv.width, cv.height);
  const l = res.multiHandLandmarks && res.multiHandLandmarks[0];
  if (!l || $('pause').checked) {
    if (++lostFrames > 5) {
      stableMode = 'idle'; lastY = null;
      statusEl.textContent = $('pause').checked ? 'Paused' : 'No hand';
      if (!hidden) { send({ kind: 'hide' }); hidden = true; }
    }
    return;
  }
  lostFrames = 0;
  ctx.fillStyle = '#4cf';
  l.forEach(p => { ctx.beginPath(); ctx.arc(p.x * cv.width, p.y * cv.height, 4, 0, 7); ctx.fill(); });

  const m = classify(l);
  if (m === rawMode) modeCount++; else { rawMode = m; modeCount = 0; }
  const prev = stableMode;
  if (modeCount >= 1) stableMode = rawMode;
  if (stableMode !== prev) lastY = null;
  statusEl.textContent = LABELS[stableMode];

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
  if (stableMode === 'ok' || stableMode === 'two') {
    const y = stableMode === 'ok' ? l[9].y : (l[8].y + l[12].y) / 2;
    if (lastY !== null) {
      let dy = (y - lastY) * parseFloat($('gain').value);
      if ($('invert').checked) dy = -dy;
      send({ kind: 'scroll', dy });
    }
    lastY = y;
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
  hands.setOptions({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.7, minTrackingConfidence: 0.6 });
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
