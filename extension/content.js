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
    if (!el) return null;
    const o = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new MouseEvent('mousedown', o));
    if (el.focus) el.focus();
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.click();
    ripple();
    return el;
  }

  // ---------- hologram keyboard ----------
  let kb = null, kbShift = false, kbTarget = null, hot = null;
  const KROWS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', ['⌫', 'bs']],
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ['↵', 'enter']],
    [['⇧', 'shift'], 'z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '?'],
    [['✕', 'close'], ['space', 'space', true]]
  ];
  const isEditable = el => el && (el.isContentEditable || el.tagName === 'TEXTAREA' ||
    (el.tagName === 'INPUT' && !/^(button|checkbox|radio|submit|reset|file|image|range|color)$/i.test(el.type)));
  document.addEventListener('focusin', e => { if (isEditable(e.target) && !(kb && kb.contains(e.target))) kbTarget = e.target; }, true);

  function buildKb() {
    const st = document.createElement('style');
    st.textContent =
      '.hmk{position:fixed;left:50%;bottom:4vh;transform:translateX(-50%) perspective(900px) rotateX(14deg);width:min(860px,92vw);' +
      'padding:14px 16px 8px;box-sizing:border-box;z-index:2147483646;display:none;user-select:none;color:#c8f8ff;' +
      'font:600 20px/1 system-ui,sans-serif;background:linear-gradient(180deg,rgba(0,200,255,.16),rgba(0,120,255,.08));' +
      'backdrop-filter:blur(5px);border:1px solid rgba(80,230,255,.55);border-radius:16px;' +
      'box-shadow:0 0 28px rgba(0,220,255,.35),inset 0 0 30px rgba(0,200,255,.15)}' +
      '.hmk::before{content:"";position:absolute;inset:0;border-radius:16px;pointer-events:none;' +
      'background:repeating-linear-gradient(0deg,rgba(120,240,255,.07) 0 2px,transparent 2px 5px)}' +
      '.hmk-r{display:flex;gap:8px;justify-content:center;margin-bottom:8px}' +
      '.hmk-k{flex:1;max-width:64px;height:52px;display:flex;align-items:center;justify-content:center;box-sizing:border-box;' +
      'border:1px solid rgba(80,230,255,.5);border-radius:10px;background:rgba(0,180,255,.10);text-shadow:0 0 8px rgba(80,230,255,.9)}' +
      '.hmk-k.w{flex:6;max-width:none}.hmk-k.hot{background:rgba(80,240,255,.35);box-shadow:0 0 16px rgba(80,240,255,.8)}' +
      '.hmk-k.fl{background:rgba(255,255,255,.65);color:#002}' +
      '@media (prefers-reduced-motion:no-preference){.hmk.on{animation:hmkin .25s ease-out}}' +
      '@keyframes hmkin{from{opacity:0;transform:translateX(-50%) perspective(900px) rotateX(30deg) translateY(30px)}}';
    document.documentElement.appendChild(st);
    kb = document.createElement('div');
    kb.className = 'hmk';
    KROWS.forEach(row => {
      const r = document.createElement('div'); r.className = 'hmk-r';
      row.forEach(k => {
        const b = document.createElement('div');
        const [label, id, wide] = Array.isArray(k) ? k : [k, k];
        b.className = 'hmk-k' + (wide ? ' w' : ''); b.textContent = label; b.dataset.k = id;
        r.appendChild(b);
      });
      kb.appendChild(r);
    });
    kb.addEventListener('mousedown', e => e.preventDefault());       // keep focus in the text box
    kb.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-k]'); if (b) press(b); });
    document.documentElement.appendChild(kb);
  }
  const kbOn = () => kb && kb.style.display === 'block';
  function showKb(on) {
    if (!kb) buildKb();
    kb.style.display = on ? 'block' : 'none';
    kb.classList.toggle('on', on);
  }
  function relabel() {
    kb.querySelectorAll('[data-k]').forEach(b => { if (/^[a-z]$/.test(b.dataset.k)) b.textContent = kbShift ? b.dataset.k.toUpperCase() : b.dataset.k; });
  }
  function press(b) {
    const k = b.dataset.k;
    b.classList.add('fl'); setTimeout(() => b.classList.remove('fl'), 120);
    if (k === 'close') { showKb(false); return; }
    if (k === 'shift') { kbShift = !kbShift; relabel(); return; }
    const t = kbTarget && document.contains(kbTarget) ? kbTarget : null;
    if (!t) { toast('Click a text box first'); return; }
    t.focus();
    if (k === 'bs') { document.execCommand('delete'); return; }
    if (k === 'enter') {
      if (t.tagName === 'TEXTAREA' || t.isContentEditable) document.execCommand('insertText', false, '\n');
      else {
        ['keydown', 'keypress', 'keyup'].forEach(n => t.dispatchEvent(new KeyboardEvent(n, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true })));
        if (t.form && t.form.requestSubmit) t.form.requestSubmit();
      }
      return;
    }
    const ch = k === 'space' ? ' ' : (kbShift ? k.toUpperCase() : k);
    if (!document.execCommand('insertText', false, ch) && t.setRangeText) {
      t.setRangeText(ch, t.selectionStart, t.selectionEnd, 'end');
      t.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (kbShift) { kbShift = false; relabel(); }
  }
  function kbHover() {
    const e = document.elementFromPoint(x, y);
    const b = e && e.closest ? e.closest('[data-k]') : null;
    if (b !== hot) { if (hot) hot.classList.remove('hot'); hot = b; if (b) b.classList.add('hot'); }
  }

  chrome.runtime.onMessage.addListener(m => {
    if (!m || m.target !== 'page') return;
    ensure();
    switch (m.kind) {
      case 'hide': cur.style.display = 'none'; vel = 0; break;
      case 'cursor':
        x = m.nx * innerWidth; y = m.ny * innerHeight;
        cur.style.display = 'block'; place(1);
        if (kbOn()) kbHover();
        break;
      case 'click':
        x = m.nx * innerWidth; y = m.ny * innerHeight;
        cur.style.display = 'block'; place(0.6);
        { const hit = click(); if (!(hit && kb && kb.contains(hit))) toast('Click'); }
        break;
      case 'scrollv':
        vel = m.v; lastV = Date.now();
        if (vel !== 0 && !raf) { lastFrame = performance.now(); raf = requestAnimationFrame(loop); }
        break;
      case 'toast': toast(m.text); break;
      case 'kbd': { const on = !kbOn(); showKb(on); toast('Keyboard ' + (on ? 'ON' : 'OFF')); break; }
      case 'top': {
        toast('Top ↑');
        const t = scrollableAt(document.elementFromPoint(x, y));
        if (t) t.scrollTo({ top: 0, behavior: 'smooth' });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        break;
      }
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
