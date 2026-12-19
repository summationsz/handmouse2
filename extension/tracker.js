const $ = id => document.getElementById(id);
const video = $('v'), cv = $('c'), ctx = cv.getContext('2d');
const statusRaw = $('status'), dbgRaw = $('dbg');
let dbgT = 0;
const statusEl = { set textContent(t) { if (statusRaw.textContent !== t) statusRaw.textContent = t; } };
const dbg = { set textContent(t) { const n = performance.now(); if (n - dbgT > 250) { dbgT = n; dbgRaw.textContent = t; } } };

// ---------- settings ----------
const bind = (id, key, def, reload) => {
  $(id).value = localStorage.getItem(key) || def;
  $(id).onchange = () => { localStorage.setItem(key, $(id).value); if (reload) location.reload(); };
};
$('invert').checked = localStorage.getItem('hm_invert') === '1';
$('invert').onchange = () => localStorage.setItem('hm_invert', $('invert').checked ? '1' : '0');
$('tilt').checked = localStorage.getItem('hm_tilt') !== '0';
$('tilt').onchange = () => localStorage.setItem('hm_tilt', $('tilt').checked ? '1' : '0');
bind('cspeed', 'hm7_cspeed', '4');
bind('gain', 'hm7_gain', '5');
bind('swipe', 'hm5_swipe', '1.6');
bind('fps', 'hm_fps', '30', true);
const targetFps = parseInt($('fps').value) || 30;

let lastSent = '-';
const LOGGED = ['nav', 'tab', 'zoom', 'click', 'home', 'emoji'];
const send = m => {
  if (LOGGED.includes(m.kind)) lastSent = m.kind + (m.dir ? ' ' + m.dir : '') + (m.factor ? ' ' + m.factor.toFixed(2) : '') + (m.text ? ' ' + m.text : '');
  try { chrome.runtime.sendMessage({ target: 'page', ...m }).catch(() => {}); } catch (e) {}
};
let lastHud = '', lastHudT = 0;
const hud = t => { const n = performance.now(); if (t === lastHud && n - lastHudT < 400) return; lastHud = t; lastHudT = n; send({ kind: 'toast', text: t }); };

const TESTS = {
  back: { kind: 'nav', dir: 'back' }, forward: { kind: 'nav', dir: 'forward' },
  tabL: { kind: 'tab', dir: 'left' }, tabR: { kind: 'tab', dir: 'right' },
  zin: { kind: 'zoom', factor: 1.2 }, zout: { kind: 'zoom', factor: 0.83 }, home: { kind: 'home' }
};
document.querySelectorAll('[data-t]').forEach(b => b.onclick = () => send(TESTS[b.dataset.t]));

// ---------- geometry (aspect-aware) ----------
let asp = 4 / 3;
const d = (a, b) => Math.hypot((a.x - b.x) * asp, a.y - b.y);
const ext = (l, tip, pip) => d(l[tip], l[0]) > d(l[pip], l[0]) * 1.1;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ---------- One Euro filter ----------
class OneEuro {
  constructor(minCut, beta) { this.minCut = minCut; this.beta = beta; this.t = null; }
  reset() { this.t = null; }
  a(cut, dt) { return 1 / (1 + 1 / (2 * Math.PI * cut) / dt); }
  f(x, t) {
    if (this.t === null) { this.t = t; this.x = x; this.dx = 0; return x; }
    const dt = Math.max(0.001, (t - this.t) / 1000);
    this.dx += this.a(1, dt) * ((x - this.x) / dt - this.dx);
    this.x += this.a(this.minCut + this.beta * Math.abs(this.dx), dt) * (x - this.x);
    this.t = t; return this.x;
  }
}
const eux = new OneEuro(1.5, 8), euy = new OneEuro(1.5, 8);

// ---------- palm swipe tracker ----------
const newTracker = () => ({ run: [], gap: 0, armed: true, last: 0 });
function swipeStep(tr, active, x, y, size, now) {
  if (!active) { if (++tr.gap > 6) { tr.run = []; tr.armed = true; } return 0; }
  tr.gap = 0;
  tr.run.push({ t: now, x, y });
  while (tr.run.length && now - tr.run[0].t > 500) tr.run.shift();
  const r = tr.run;
  if (r.length < 5) return 0;
  const a = r[0], b = r[r.length - 1];
  const dx = (b.x - a.x) * asp, dy = b.y - a.y;
  if (!tr.armed) {
    const rec = r.filter(s => now - s.t < 250);
    if (rec.length >= 4 && Math.hypot((b.x - rec[0].x) * asp, b.y - rec[0].y) < 0.3 * size) tr.armed = true;
    return 0;
  }
  if (now - tr.last < 800) return 0;
  const need = size * parseFloat($('swipe').value);
  if (Math.abs(dx) > need && Math.abs(dy) < 0.5 * Math.abs(dx)) {
    const c = r[Math.max(0, r.length - 3)];
    if (Math.sign(b.x - c.x) !== Math.sign(dx)) return 0;
    tr.last = now; tr.armed = false; tr.run = [];
    return dx > 0 ? 1 : -1;
  }
  return 0;
}

// ---------- per-hand state (slot 0 = left in the mirrored view, slot 1 = right) ----------
const newSlot = x => ({ pinch: false, pinchRaw: false, raw: 'idle', stable: 'idle', cnt: 0, lastX: x, missing: 99,
  pinchFrames: 0, clicked: false, anchor: null, sy: null, pf: null,
  gunFrames: 0, gunGap: 0, gunFired: false, gunDir: null, swipe: newTracker() });
const slots = [newSlot(0.25), newSlot(0.75)];
const resetSlot = S => Object.assign(S, newSlot(S.lastX));

let cx = 0.5, cy = 0.5, lastCursorT = 0, lastClick = 0, lastTab = 0, lastHome = 0, lastEmoji = 0, lastToggle = 0;
let hidden = true, lostFrames = 0, scrolling = false, lastScrollHud = 0;
let zoomCount = 0, zoomMiss = 0, zoomRef = null, mid1 = 0, mid2 = 0;
let frames = 0, fps = 0, fpsT = performance.now(), enabled = true, tiltDeg = null;
const holds = { palm: { start: 0, miss: 0, pos: null }, fist: { start: 0, miss: 0, pos: null } };

function hold(H, cond, pts, now, ms, still) {
  if (cond) {
    H.miss = 0;
    if (!H.start || (still && pts.some((q, i) => d(q, H.pos[i]) > 0.12))) { H.start = now; H.pos = pts.map(q => ({ x: q.x, y: q.y })); return false; }
    if (now - H.start > ms) { H.start = 0; return true; }
    return false;
  }
  if (++H.miss > 3) H.start = 0;
  return false;
}

function setScroll(v, stopHud) {
  if (v === 0) {
    if (scrolling) { scrolling = false; send({ kind: 'scrollv', v: 0 }); if (stopHud) hud('Scroll stopped'); }
    return;
  }
  const now = performance.now();
  if (!scrolling && now - lastScrollHud > 1200) { lastScrollHud = now; hud(v < 0 ? 'Scrolling ↑' : 'Scrolling ↓'); }
  scrolling = true;
  send({ kind: 'scrollv', v });
}

function setEnabled(v) {
  enabled = v;
  const b = $('power');
  b.textContent = v ? 'ON (click to turn off)' : 'OFF (click to turn on)';
  b.style.background = v ? '#1f56e0' : '#3a4350';
  slots.forEach(resetSlot); zoomRef = null; zoomCount = 0;
  setScroll(0); send({ kind: 'hide' }); hidden = true;
  send({ kind: 'toast', text: 'Hand Mouse ' + (v ? 'ON' : 'OFF') });
}
$('power').onclick = () => setEnabled(!enabled);

// ---------- pose ----------
function classify(l, S) {
  const size = d(l[0], l[9]);
  const f = [ext(l, 8, 6), ext(l, 12, 10), ext(l, 16, 14), ext(l, 20, 18)];
  const [idx, mid, rng, pky] = f;
  const ratio = d(l[4], l[8]) / size;
  S.pinchRaw = S.pinchRaw ? ratio < 0.42 : ratio < 0.25;
  const fist = d(l[8], l[5]) < 0.5 * size && d(l[12], l[9]) < 0.62 * size &&
               d(l[16], l[13]) < 0.62 * size && d(l[20], l[17]) < 0.62 * size;
  S.pinch = S.pinchRaw && !fist;
  const others = (mid ? 1 : 0) + (rng ? 1 : 0) + (pky ? 1 : 0);
  let mode = 'idle', dir = null;
  if (fist) mode = 'fist';
  else if (S.pinch) mode = others >= 2 ? 'ok' : 'click';
  else if (idx && mid && rng && pky) mode = 'palm';
  else if (mid && !idx && !rng && !pky) mode = 'middle';
  else if (idx && mid && !rng && !pky) mode = 'two';
  else if (idx && !mid && !rng && !pky) {
    const dxm = (l[5].x - l[8].x) * asp, dy = l[8].y - l[5].y;      // + = pointing right on screen
    const horizontal = Math.abs(dxm) > 1.2 * Math.abs(dy);
    const thumbOut = d(l[4], l[5]) > 0.6 * size;
    if (horizontal && thumbOut) { mode = 'gun'; dir = dxm > 0 ? 'right' : 'left'; }
    else mode = 'point';
  }
  return { mode, dir, f, ratio, size, pinch: S.pinch };
}

const LABELS = { point: 'Pointing', click: 'Pinch (click)', ok: 'Pinch', two: 'Scroll ✌', palm: 'Palm (swipe)',
  fist: 'Fist', middle: '🖕', gun: 'Gun (tab)', idle: 'Idle' };

function act(l, S, h, now, own, other) {
  const m = h.mode;
  if (m === S.raw) S.cnt++; else { S.raw = m; S.cnt = 0; }
  const prev = S.stable;
  if (S.cnt >= 1) S.stable = S.raw;
  if (S.stable !== prev) {
    if (prev === 'two') { S.anchor = null; S.sy = null; }
    if (S.stable === 'point') { S.pf = null; eux.reset(); euy.reset(); }
  }

  // cursor: relative movement with gain (small hand movement = big cursor travel)
  if (S.stable === 'point' && !own.cursor) {
    own.cursor = true; lastCursorT = now; hidden = false;
    const fx = eux.f(1 - l[8].x, now), fy = euy.f(l[8].y, now);
    if (h.ratio >= 0.6) {                               // frozen while the thumb closes in for a click
      if (S.pf) {
        const g = parseFloat($('cspeed').value);
        cx = clamp(cx + (fx - S.pf[0]) * g, 0, 1);
        cy = clamp(cy + (fy - S.pf[1]) * g, 0, 1);
      }
      send({ kind: 'cursor', nx: cx, ny: cy });
    }
    S.pf = [fx, fy];
  }

  // click: thumb + index pinch, others curled, held ~3 frames, once per pinch
  if (h.pinch && m === 'click') {
    S.pinchFrames++;
    if (S.pinchFrames >= 3 && !S.clicked && !other.pinch && now - lastClick > 250 && now - lastCursorT < 1500) {
      S.clicked = true; lastClick = now;
      send({ kind: 'click', nx: cx, ny: cy });
    }
  } else if (!h.pinch) { S.pinchFrames = 0; S.clicked = false; }

  // scroll: two fingers, hold above/below where you started = keep scrolling; return = stop
  if (S.stable === 'two' && !own.scroll) {
    own.scroll = true;
    const y = (l[8].y + l[12].y) / 2;
    S.sy = S.sy === null ? y : S.sy * 0.5 + y * 0.5;
    if (S.anchor === null) S.anchor = S.sy;
    const D = S.sy - S.anchor, dz = 0.04;
    let v = Math.abs(D) > dz ? Math.sign(D) * (Math.abs(D) - dz) * parseFloat($('gain').value) : 0;
    if ($('invert').checked) v = -v;
    setScroll(v, false);
  }

  // open palm swipe: right = forward, left = back
  const sp = swipeStep(S.swipe, m === 'palm', 1 - l[9].x, l[9].y, h.size, now);
  if (sp) send({ kind: 'nav', dir: sp > 0 ? 'forward' : 'back' });

  // gun finger: points right/left = switch tab (hold ~6 frames, once per gesture)
  if (m === 'gun') {
    S.gunGap = 0;
    if (S.gunDir !== h.dir) { S.gunDir = h.dir; S.gunFrames = 0; }
    if (++S.gunFrames >= 6 && !S.gunFired && now - lastTab > 900) {
      S.gunFired = true; lastTab = now;
      send({ kind: 'tab', dir: h.dir });
    }
  } else if (++S.gunGap > 3) { S.gunFrames = 0; S.gunFired = false; S.gunDir = null; }
}

function onResults(res) {
  ctx.clearRect(0, 0, cv.width, cv.height);
  frames++;
  { const t = performance.now(); if (t - fpsT >= 1000) { fps = frames; frames = 0; fpsT = t; } }
  const hands = res.multiHandLandmarks || [];
  if (!hands.length) {
    if (++lostFrames > 5) {
      slots.forEach(resetSlot); zoomRef = null; zoomCount = 0; mid1 = mid2 = 0;
      holds.palm.start = holds.fist.start = 0; setScroll(0);
      statusEl.textContent = enabled ? 'No hand' : 'OFF: hold both open palms to turn on';
      dbg.textContent = 'v7 | fps ' + fps + ' | hands: 0 | tilt ' + (tiltDeg === null ? '-' : tiltDeg.toFixed(0) + '°') + '\nlast sent: ' + lastSent;
      if (!hidden) { send({ kind: 'hide' }); hidden = true; }
    }
    return;
  }
  lostFrames = 0;
  const now = performance.now();
  ctx.fillStyle = '#4cf';
  ctx.beginPath(); hands.forEach(l => l.forEach(p => { const px = p.x * cv.width, py = p.y * cv.height; ctx.moveTo(px + 3, py); ctx.arc(px, py, 3, 0, 7); })); ctx.fill();

  // assign hands to slots
  const used = [null, null];
  const hx = hands.map(l => 1 - l[9].x);
  if (hands.length >= 2) {
    const order = [0, 1].sort((a, b) => hx[a] - hx[b]);
    used[0] = order[0]; used[1] = order[1];
  } else {
    used[Math.abs(hx[0] - slots[0].lastX) <= Math.abs(hx[0] - slots[1].lastX) ? 0 : 1] = 0;
  }
  const hs = [null, null];
  for (let s = 0; s < 2; s++) {
    if (used[s] === null) { if (++slots[s].missing > 5) resetSlot(slots[s]); continue; }
    const l = hands[used[s]];
    slots[s].missing = 0; slots[s].lastX = hx[used[s]];
    hs[s] = { l, h: classify(l, slots[s]) };
  }

  const names = ['L', 'R'];
  dbg.textContent = 'v7 | fps ' + fps + ' | hands: ' + hands.length + ' | tilt ' + (tiltDeg === null ? '-' : tiltDeg.toFixed(0) + '°') + '\n' +
    hs.map((o, s) => o ? names[s] + ': ' + o.h.mode + ' [' + o.h.f.map(x => x ? 1 : 0).join('') + '] pinch ' + o.h.ratio.toFixed(2) : null)
      .filter(Boolean).join('\n') + '\nlast sent: ' + lastSent;

  const both = hs[0] && hs[1];
  const bothMode = m => both && hs[0].h.mode === m && hs[1].h.mode === m;
  const pts = both ? [hs[0].l[9], hs[1].l[9]] : null;

  // both open palms held still 0.5 s: toggle on/off (works while off too)
  if (hold(holds.palm, bothMode('palm'), pts, now, 500, true) && now - lastToggle > 2500) { lastToggle = now; setEnabled(!enabled); return; }
  if (!enabled) { statusEl.textContent = 'OFF: hold both open palms to turn on'; return; }

  // both fists held 0.5 s: site home
  if (hold(holds.fist, bothMode('fist'), pts, now, 500, false) && now - lastHome > 2500) { lastHome = now; send({ kind: 'home' }); }
  if (bothMode('fist')) { setScroll(0, true); statusEl.textContent = 'Both fists: hold for home'; return; }

  // middle finger: one hand = 🖕, both hands = 🖕🖕
  const nm = hs.filter(o => o && o.h.mode === 'middle').length;
  if (nm === 2) { mid2++; mid1 = 0; if (mid2 >= 6 && now - lastEmoji > 1500) { lastEmoji = now; send({ kind: 'emoji', text: '🖕🖕' }); } }
  else if (nm === 1) { mid2 = 0; if (++mid1 >= 10 && now - lastEmoji > 1500) { lastEmoji = now; send({ kind: 'emoji', text: '🖕' }); } }
  else { mid1 = mid2 = 0; }

  // zoom: BOTH hands pinching (thumb + index). Apart = in, together = out.
  if (both && hs[0].h.pinch && hs[1].h.pinch) {
    zoomMiss = 0; zoomCount++;
    if (zoomCount >= 3) {
      const mid = o => ({ x: (o.l[4].x + o.l[8].x) / 2, y: (o.l[4].y + o.l[8].y) / 2 });
      const dist = d(mid(hs[0]), mid(hs[1]));
      if (zoomRef === null) zoomRef = dist;
      else {
        const r = dist / zoomRef;
        if (Math.abs(r - 1) > 0.04) { send({ kind: 'zoom', factor: clamp(r, 0.8, 1.25) }); hud(r > 1 ? 'Zoom +' : 'Zoom −'); zoomRef = dist; }
      }
      slots.forEach(S => { S.clicked = true; S.pinchFrames = 0; });
      setScroll(0);
      statusEl.textContent = 'Zoom (both pinching)';
      return;
    }
  } else if (++zoomMiss > 4) { zoomCount = 0; zoomRef = null; }

  // each hand does its own thing at the same time
  const own = { cursor: false, scroll: false };
  for (const s of [1, 0]) if (hs[s]) act(hs[s].l, slots[s], hs[s].h, now, own, slots[1 - s]);
  if (!own.scroll) setScroll(0, hs.some(o => o && o.h.mode === 'fist'));   // fist = stop scrolling

  statusEl.textContent = hs.map((o, s) => o ? names[s] + ': ' + (LABELS[slots[s].stable] || slots[s].stable) : null)
    .filter(Boolean).join('  |  ');
}

// ---------- head tilt -> tabs (needs lib/face_detection) ----------
const tilt = { armed: true, start: 0 };
function onFace(res) {
  const det = res.detections && res.detections[0];
  const k = det && (det.landmarks || det.keypoints);
  if (!k || k.length < 2) { tiltDeg = null; return; }
  const A = k[0].x < k[1].x ? k[0] : k[1], B = k[0].x < k[1].x ? k[1] : k[0];   // A = image-left eye
  const deg = Math.atan2(B.y - A.y, (B.x - A.x) * asp) * 180 / Math.PI;       // < 0: tilted to your right
  tiltDeg = deg;
  if (!enabled || !$('tilt').checked) { tilt.start = 0; return; }
  const now = performance.now(), a = Math.abs(deg);
  if (a < 7) { tilt.armed = true; tilt.start = 0; }
  else if (tilt.armed && a > 15 && now - lastTab > 900) {
    if (!tilt.start) tilt.start = now;
    else if (now - tilt.start > 250) { tilt.armed = false; tilt.start = 0; lastTab = now; send({ kind: 'tab', dir: deg < 0 ? 'right' : 'left' }); }
  } else if (a < 15) tilt.start = 0;
}

async function start() {
  if (typeof Hands === 'undefined') { statusEl.textContent = 'Missing lib/hands: run the fetch-libs workflow'; return; }
  const saved = localStorage.getItem('hm_cam');
  const sel = $('camsel');
  try {
    const vc = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: targetFps >= 45 ? 60 : 30 } };
    if (saved) vc.deviceId = { exact: saved };
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: vc }); }
    catch (e) { delete vc.deviceId; stream = await navigator.mediaDevices.getUserMedia({ video: vc }); }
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

  let fd = null;
  if (typeof FaceDetection !== 'undefined') {
    fd = new FaceDetection({ locateFile: f => 'lib/face_detection/' + f });
    fd.setOptions({ model: 'short', minDetectionConfidence: 0.5 });
    fd.onResults(onFace);
  }

  let busy = false, lastRun = 0, n = 0;
  const tick = new Worker('tick-worker.js');
  tick.onmessage = async () => {
    const t = performance.now();
    if (busy || video.readyState < 2 || t - lastRun < 1000 / targetFps - 2) return;
    lastRun = t; busy = true;
    try {
      await hands.send({ image: video });
      if (fd && $('tilt').checked && ++n % 4 === 0) await fd.send({ image: video });   // face at ~1/4 rate: cheap
    } catch (e) {}
    busy = false;
  };
  statusEl.textContent = 'No hand';
}
start();
