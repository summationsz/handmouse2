const $ = id => document.getElementById(id);
const video = $('v'), cv = $('c'), ctx = cv.getContext('2d');
const statusRaw = $('status'), dbgRaw = $('dbg');
let dbgT = 0;
const statusEl = { set textContent(t) { if (statusRaw.textContent !== t) statusRaw.textContent = t; } };
const dbg = { set textContent(t) { const n = performance.now(); if (n - dbgT > 250) { dbgT = n; dbgRaw.textContent = t; } } };

// tracking rate (stable default 30; raise if your PC keeps up)
$('fps').value = localStorage.getItem('hm_fps') || '30';
$('fps').onchange = () => { localStorage.setItem('hm_fps', $('fps').value); location.reload(); };
const targetFps = parseInt($('fps').value) || 30;

$('invert').checked = localStorage.getItem('hm_invert') === '1';
$('gain').value = localStorage.getItem('hm_gain') || '3';
$('invert').onchange = () => localStorage.setItem('hm_invert', $('invert').checked ? '1' : '0');
$('gain').onchange = () => localStorage.setItem('hm_gain', $('gain').value);

let lastSent = '-';
const send = m => {
  if (['nav', 'tab', 'zoom', 'click'].includes(m.kind)) lastSent = m.kind + (m.dir ? ' ' + m.dir : '') + (m.factor ? ' ' + m.factor.toFixed(2) : '');
  try { chrome.runtime.sendMessage({ target: 'page', ...m }).catch(() => {}); } catch (e) {}
};

const TESTS = {
  back: { kind: 'nav', dir: 'back' }, forward: { kind: 'nav', dir: 'forward' },
  tabL: { kind: 'tab', dir: 'left' }, tabR: { kind: 'tab', dir: 'right' },
  zin: { kind: 'zoom', factor: 1.2 }, zout: { kind: 'zoom', factor: 0.83 }
};
document.querySelectorAll('[data-t]').forEach(b => b.onclick = () => send(TESTS[b.dataset.t]));

// ---- geometry (aspect-aware so any camera shape works, e.g. a phone camera) ----
let asp = 4 / 3;                                   // video width / height
const d = (a, b) => Math.hypot((a.x - b.x) * asp, a.y - b.y);
const ext = (l, tip, pip) => d(l[tip], l[0]) > d(l[pip], l[0]) * 1.1;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ---- per-hand state: slot 0 = hand on the left of the (mirrored) view, slot 1 = right ----
const newSlot = x => ({ pinch: false, raw: 'idle', stable: 'idle', cnt: 0, lastY: null, buf: [], lastSwipe: 0, lastX: x, missing: 99 });
const slots = [newSlot(0.25), newSlot(0.75)];
const resetSlot = S => { S.raw = S.stable = 'idle'; S.cnt = 0; S.lastY = null; S.buf = []; S.pinch = false; };

// shared cursor (either hand can point; the other hand can click/scroll/swipe at the same time)
let cx = 0.5, cy = 0.5;
const curHist = [];
let hidden = true, lostFrames = 0;
let zoomCount = 0, zoomMiss = 0, zoomRef = null;
let frames = 0, fps = 0, fpsT = performance.now();
let enabled = true, holdStart = 0, holdMiss = 0, holdPos = null, lastToggle = 0;

function setEnabled(v) {
  enabled = v;
  const b = $('power');
  b.textContent = v ? 'ON (click to turn off)' : 'OFF (click to turn on)';
  b.style.background = v ? '#1f56e0' : '#3a4350';
  slots.forEach(resetSlot); zoomRef = null; zoomCount = 0;
  send({ kind: 'hide' }); hidden = true;
  send({ kind: 'toast', text: 'Hand Mouse ' + (v ? 'ON' : 'OFF') });
}
$('power').onclick = () => setEnabled(!enabled);

function classify(l, S) {
  const size = d(l[0], l[9]);
  const f = [ext(l, 8, 6), ext(l, 12, 10), ext(l, 16, 14), ext(l, 20, 18)];
  const [idx, mid, rng, pky] = f;
  const ratio = d(l[4], l[8]) / size;
  S.pinch = S.pinch ? ratio < 0.45 : ratio < 0.28;
  const others = (mid ? 1 : 0) + (rng ? 1 : 0) + (pky ? 1 : 0);
  let mode = 'idle';
  if (S.pinch) mode = others >= 2 ? 'ok' : 'click';
  else if (idx && mid && rng) mode = 'palm';
  else if (pky && !idx && !mid && !rng) mode = 'pinky';
  else if (idx && mid && !rng && !pky) mode = 'two';
  else if (idx && !mid && !rng && !pky) mode = 'point';
  return { mode, f, ratio, size };
}

const LABELS = {
  point: 'Pointing', click: 'Click', ok: 'Scroll 👌', two: 'Scroll ✌', palm: 'Palm (swipe)',
  pinky: 'Pinky (swipe)', idle: 'Idle'
};

function act(l, S, h, now, own) {
  const m = h.mode;
  if (m === S.raw) S.cnt++; else { S.raw = m; S.cnt = 0; }
  const prev = S.stable;
  if (S.cnt >= 1) S.stable = S.raw;
  if (S.stable !== prev) S.lastY = null;

  // cursor: first pointing hand wins this frame (right hand first)
  if (S.stable === 'point' && !own.cursor) {
    own.cursor = true;
    const nx = clamp(((1 - l[8].x) - 0.15) / 0.7, 0, 1);
    const ny = clamp((l[8].y - 0.1) / 0.7, 0, 1);
    cx += (nx - cx) * 0.35; cy += (ny - cy) * 0.35;
    curHist.push([cx, cy]); if (curHist.length > 6) curHist.shift();
    send({ kind: 'cursor', nx: cx, ny: cy }); hidden = false;
  }

  // click: pinch with either hand, at the shared cursor position
  if (S.stable === 'click' && prev !== 'click') {
    const p = curHist.length ? curHist[0] : [cx, cy];
    send({ kind: 'click', nx: p[0], ny: p[1] }); hidden = false;
  }

  // scroll (👌 or two fingers), one hand at a time
  if ((S.stable === 'ok' || S.stable === 'two') && !own.scroll) {
    own.scroll = true;
    const y0 = S.stable === 'ok' ? l[9].y : (l[8].y + l[12].y) / 2;
    const y = S.lastY === null ? y0 : S.lastY * 0.35 + y0 * 0.65;   // light smoothing
    if (S.lastY !== null) {
      let dy = (y - S.lastY) * parseFloat($('gain').value);
      if ($('invert').checked) dy = -dy;
      send({ kind: 'scroll', dy });
    }
    S.lastY = y;
  }

  // swipes use the raw pose each frame so flicker doesn't break them
  S.buf.push({ t: now, x: 1 - l[9].x, y: l[9].y, m });
  S.buf = S.buf.filter(s => now - s.t < 700);
  if ((m === 'palm' || m === 'pinky') && now - S.lastSwipe > 1000) {
    const mine = S.buf.filter(s => s.m === m);
    if (mine.length >= 4 && mine.length >= S.buf.length * 0.6) {
      const a = mine[0], b = mine[mine.length - 1];
      const dx = (b.x - a.x) * asp, dy = b.y - a.y;     // both in height units
      if (Math.abs(dx) > Math.max(0.1, h.size) && Math.abs(dy) < Math.abs(dx)) {
        const right = dx > 0;
        if (m === 'palm') send({ kind: 'nav', dir: right ? 'forward' : 'back' });
        else send({ kind: 'tab', dir: right ? 'right' : 'left' });
        S.lastSwipe = now; S.buf = [];
      }
    }
  }
}

function onResults(res) {
  ctx.clearRect(0, 0, cv.width, cv.height);
  frames++;
  { const t = performance.now(); if (t - fpsT >= 1000) { fps = frames; frames = 0; fpsT = t; } }
  const hands = res.multiHandLandmarks || [];
  if (!hands.length) {
    if (++lostFrames > 5) {
      slots.forEach(resetSlot); zoomRef = null; zoomCount = 0; holdStart = 0;
      statusEl.textContent = enabled ? 'No hand' : 'OFF: hold both palms still to turn on';
      dbg.textContent = 'v4 | fps ' + fps + ' | hands: 0 | last sent: ' + lastSent;
      if (!hidden) { send({ kind: 'hide' }); hidden = true; }
    }
    return;
  }
  lostFrames = 0;
  const now = performance.now();
  ctx.fillStyle = '#4cf';
  ctx.beginPath(); hands.forEach(l => l.forEach(p => { const px = p.x * cv.width, py = p.y * cv.height; ctx.moveTo(px + 3, py); ctx.arc(px, py, 3, 0, 7); })); ctx.fill();

  // ---- assign hands to slots ----
  const used = [null, null];
  const hx = hands.map(l => 1 - l[9].x);
  if (hands.length >= 2) {
    const order = [0, 1].sort((a, b) => hx[a] - hx[b]);   // left-in-view first
    used[0] = order[0]; used[1] = order[1];
  } else {
    const s = Math.abs(hx[0] - slots[0].lastX) <= Math.abs(hx[0] - slots[1].lastX) ? 0 : 1;
    used[s] = 0;
  }
  const hs = [null, null];
  for (let s = 0; s < 2; s++) {
    if (used[s] === null) { if (++slots[s].missing > 5) resetSlot(slots[s]); continue; }
    const l = hands[used[s]];
    slots[s].missing = 0; slots[s].lastX = hx[used[s]];
    hs[s] = { l, h: classify(l, slots[s]) };
  }

  const names = ['L', 'R'];
  dbg.textContent = 'v4 | fps ' + fps + ' | hands: ' + hands.length + '\n' +
    hs.map((o, s) => o ? names[s] + ': ' + o.h.mode + ' [' + o.h.f.map(x => x ? 1 : 0).join('') + '] pinch ' + o.h.ratio.toFixed(2) : null)
      .filter(Boolean).join('\n') + '\nlast sent: ' + lastSent;

  // ---- hold both open palms still ~1.2 s: toggle on/off ----
  if (hs[0] && hs[1] && hs[0].h.mode === 'palm' && hs[1].h.mode === 'palm' && now - lastToggle > 2500) {
    holdMiss = 0;
    const p = [hs[0].l[9], hs[1].l[9]];
    if (!holdStart || p.some((q, i) => d(q, holdPos[i]) > 0.12)) { holdStart = now; holdPos = p.map(q => ({ x: q.x, y: q.y })); }
    else if (now - holdStart > 1200) { lastToggle = now; holdStart = 0; setEnabled(!enabled); return; }
  } else if (++holdMiss > 3) holdStart = 0;

  if (!enabled) { statusEl.textContent = 'OFF: hold both palms still to turn on'; return; }

  // ---- two hands both 👌: zoom (apart = in, together = out) ----
  if (hs[0] && hs[1] && hs[0].h.mode === 'ok' && hs[1].h.mode === 'ok') {
    zoomMiss = 0; zoomCount++;
    if (zoomCount >= 2) {
      const dist = d(hs[0].l[9], hs[1].l[9]);
      if (zoomRef === null) zoomRef = dist;
      else {
        const r = dist / zoomRef;
        if (Math.abs(r - 1) > 0.05) { send({ kind: 'zoom', factor: r }); zoomRef = dist; }
      }
      slots.forEach(S => { S.lastY = null; S.buf = []; });
      statusEl.textContent = 'Zoom (two 👌)';
      return;
    }
  } else if (++zoomMiss > 4) { zoomCount = 0; zoomRef = null; }

  // ---- each hand does its own thing at the same time ----
  const own = { cursor: false, scroll: false };
  for (const s of [1, 0]) if (hs[s]) act(hs[s].l, slots[s], hs[s].h, now, own);

  statusEl.textContent = hs.map((o, s) => o ? names[s] + ': ' + (LABELS[slots[s].stable] || slots[s].stable) : null)
    .filter(Boolean).join('  |  ');
}

async function start() {
  if (typeof Hands === 'undefined') { statusEl.textContent = 'Missing lib/hands: run the fetch-libs workflow'; return; }
  const saved = localStorage.getItem('hm_cam');
  const sel = $('camsel');
  try {
    const video_c = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: targetFps >= 45 ? 60 : 30 } };
    if (saved) video_c.deviceId = { exact: saved };
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: video_c }); }
    catch (e) { delete video_c.deviceId; stream = await navigator.mediaDevices.getUserMedia({ video: video_c }); }
    video.srcObject = stream;
    await video.play();
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter(x => x.kind === 'videoinput');
    const cur = stream.getVideoTracks()[0].getSettings().deviceId;
    sel.innerHTML = '';
    devs.forEach((x, i) => { const o = document.createElement('option'); o.value = x.deviceId; o.textContent = x.label || ('Camera ' + (i + 1)); if (x.deviceId === cur) o.selected = true; sel.appendChild(o); });
    sel.onchange = () => { localStorage.setItem('hm_cam', sel.value); location.reload(); };
  } catch (e) { statusEl.textContent = 'Camera blocked: allow it, then reopen'; return; }

  asp = (video.videoWidth / video.videoHeight) || 4 / 3;
  cv.width = video.videoWidth || 640; cv.height = video.videoHeight || 480;
  document.getElementById('cam').style.aspectRatio = asp;

  statusEl.textContent = 'Loading model...';
  const hands = new Hands({ locateFile: f => 'lib/hands/' + f });
  hands.setOptions({ maxNumHands: 2, modelComplexity: 0, minDetectionConfidence: 0.6, minTrackingConfidence: 0.5 });
  hands.onResults(onResults);
  let busy = false;
  const tick = new Worker('tick-worker.js');
  let lastRun = 0;
  tick.onmessage = async () => {
    const t = performance.now();
    if (busy || video.readyState < 2 || t - lastRun < 1000 / targetFps - 2) return;
    lastRun = t;
    busy = true;
    try { await hands.send({ image: video }); } catch (e) {}
    busy = false;
  };
  statusEl.textContent = 'No hand';
}
start();
