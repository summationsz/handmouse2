// Top frame of every page: cursor, click, scroll, zoom, HUD confirmations, emoji, home.
if (window === window.top) {
  let cur = null, hud = null, hudT = 0;
  let x = innerWidth / 2, y = innerHeight / 2, acc = 0, sTarget = null, sT = 0;
  let vel = 0, lastV = 0, raf = 0, lastFrame = 0;

  const place = s => { cur.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + s + ')'; };

  function ensure() {
    if (cur) return;
    cur = document.createElement('div');
    cur.style.cssText = 'position:fixed;left:0;top:0;width:26px;height:26px;margin:-13px 0 0 -13px;' +
      'border:3px solid #1f56e0;border-radius:50%;background:rgba(255,255,255,.35);box-sizing:border-box;' +
      'pointer-events:none;z-index:2147483647;display:none;will-change:transform';
    document.documentElement.appendChild(cur);
  }

  // small confirmation window: shows the last command that was executed
  function toast(text) {
    if (!hud) {
      hud = document.createElement('div');
      hud.style.cssText = 'position:fixed;right:16px;bottom:16px;background:rgba(20,24,32,.92);color:#fff;' +
        'font:600 14px system-ui,sans-serif;padding:8px 14px;border-radius:10px;z-index:2147483647;' +
        'pointer-events:none;opacity:0;transition:opacity .2s;box-shadow:0 2px 10px rgba(0,0,0,.35)';
      document.documentElement.appendChild(hud);
    }
    hud.textContent = text; hud.style.opacity = '1';
    clearTimeout(hudT); hudT = setTimeout(() => { hud.style.opacity = '0'; }, 1100);
  }

  function emoji(text) {
    const e = document.createElement('div');
    e.textContent = text;
    e.style.cssText = 'position:fixed;left:50%;top:45%;transform:translate(-50%,-50%) scale(.6);font-size:150px;' +
      'line-height:1;z-index:2147483647;pointer-events:none;opacity:0;transition:transform .35s,opacity .35s';
    document.documentElement.appendChild(e);
    requestAnimationFrame(() => { e.style.opacity = '1'; e.style.transform = 'translate(-50%,-50%) scale(1)'; });
    setTimeout(() => { e.style.opacity = '0'; }, 900);
    setTimeout(() => e.remove(), 1300);
  }

  function scrollableAt(el) {
    while (el && el !== document.body && el !== document.documentElement) {
      const s = getComputedStyle(el);
      if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 2) return el;
      el = el.parentElement;
    }
    return null;
  }

  function scrollTarget() {
    const n = Date.now();
    if (n - sT > 400) { sTarget = scrollableAt(document.elementFromPoint(x, y)); sT = n; }
    return sTarget;
  }

  function scrollPx(px) {
    acc += px;
    const p = Math.trunc(acc);
    if (p === 0) return;
    acc -= p;
    const t = scrollTarget();
    const o = { top: p, left: 0, behavior: 'instant' };
    if (t) t.scrollBy(o); else window.scrollBy(o);
  }

  // continuous scrolling (joystick style); stops by itself if updates stop arriving
  function loop(ts) {
    raf = 0;
    if (vel === 0) return;
    if (Date.now() - lastV > 350) { vel = 0; return; }
    const dt = Math.min(50, ts - lastFrame) / 1000; lastFrame = ts;
    scrollPx(vel * innerHeight * dt);
    raf = requestAnimationFrame(loop);
  }

  function ripple() {
    const r = document.createElement('div');
    r.style.cssText = 'position:fixed;width:40px;height:40px;border-radius:50%;border:2px solid #1f56e0;' +
      'pointer-events:none;z-index:2147483647;left:' + (x - 20) + 'px;top:' + (y - 20) + 'px;' +
      'transition:transform .4s,opacity .4s';
    document.documentElement.appendChild(r);
    requestAnimationFrame(() => { r.style.transform = 'scale(2)'; r.style.opacity = '0'; });
    setTimeout(() => r.remove(), 450);
  }

  function click() {
    const el = document.elementFromPoint(x, y);
    if (!el) return;
    const o = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new MouseEvent('mousedown', o));
    if (el.focus) el.focus();
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.click();
    ripple();
  }

  chrome.runtime.onMessage.addListener(m => {
    if (!m || m.target !== 'page') return;
    ensure();
    switch (m.kind) {
      case 'hide': cur.style.display = 'none'; vel = 0; break;
      case 'cursor':
        x = m.nx * innerWidth; y = m.ny * innerHeight;
        cur.style.display = 'block'; place(1); break;
      case 'click':
        x = m.nx * innerWidth; y = m.ny * innerHeight;
        cur.style.display = 'block'; place(0.6);
        click(); toast('Click'); break;
      case 'scrollv':
        vel = m.v; lastV = Date.now();
        if (vel !== 0 && !raf) { lastFrame = performance.now(); raf = requestAnimationFrame(loop); }
        break;
      case 'toast': toast(m.text); break;
      case 'emoji': emoji(m.text); toast(m.text); break;
      case 'home': toast('Home'); setTimeout(() => location.assign(location.origin + '/'), 200); break;
      case 'zoom': {
        // app-level zoom first (maps, images, docs): ctrl+wheel. Fall back to browser zoom.
        const el = document.elementFromPoint(x, y) || document.body;
        const ev = new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true,
          deltaY: -Math.log(m.factor) * 400, clientX: x, clientY: y });
        const handled = !el.dispatchEvent(ev);
        if (!handled) chrome.runtime.sendMessage({ target: 'bg', kind: 'zoom', factor: m.factor });
        break;
      }
    }
  });
}
