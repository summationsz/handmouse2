// Runs in the top frame of every page: draws the cursor, scrolls and clicks.
if (window === window.top) {
  let cur = null, x = innerWidth / 2, y = innerHeight / 2, acc = 0, sTarget = null, sT = 0;
  const place = s => { cur.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + s + ')'; };

  function ensure() {
    if (cur) return;
    cur = document.createElement('div');
    cur.style.cssText = 'position:fixed;left:0;top:0;width:26px;height:26px;margin:-13px 0 0 -13px;' +
      'border:3px solid #1f56e0;border-radius:50%;background:rgba(255,255,255,.35);box-sizing:border-box;' +
      'pointer-events:none;z-index:2147483647;display:none;will-change:transform';
    document.documentElement.appendChild(cur);
  }

  function scrollableAt(el) {
    while (el && el !== document.body && el !== document.documentElement) {
      const s = getComputedStyle(el);
      if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 2) return el;
      el = el.parentElement;
    }
    return null;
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

  function toast(text) {
    const t = document.createElement('div');
    t.textContent = text;
    t.style.cssText = 'position:fixed;left:50%;top:24px;transform:translateX(-50%);background:#1f56e0;color:#fff;' +
      'font:600 16px system-ui,sans-serif;padding:8px 18px;border-radius:8px;z-index:2147483647;pointer-events:none';
    document.documentElement.appendChild(t);
    setTimeout(() => t.remove(), 800);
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
    if (m.kind === 'hide') { cur.style.display = 'none'; return; }
    if (m.kind === 'cursor') {
      x = m.nx * innerWidth; y = m.ny * innerHeight;
      cur.style.display = 'block'; place(1);
    }
    if (m.kind === 'click') {
      x = m.nx * innerWidth; y = m.ny * innerHeight;
      cur.style.display = 'block'; place(0.6);
      click();
    }
    if (m.kind === 'toast') { toast(m.text); return; }
    if (m.kind === 'zoom') {
      // Try app-level zoom first (maps, images, docs): ctrl+wheel. Fall back to browser zoom.
      const el = document.elementFromPoint(x, y) || document.body;
      const ev = new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true,
        deltaY: -Math.log(m.factor) * 400, clientX: x, clientY: y });
      const handled = !el.dispatchEvent(ev);
      if (!handled) chrome.runtime.sendMessage({ target: 'bg', kind: 'zoom', factor: m.factor });
    }
    if (m.kind === 'scroll') {
      acc += m.dy * innerHeight;          // keep fractions so slow scrolls aren't lost
      const px = Math.trunc(acc);
      if (px === 0) return;
      acc -= px;
      const nowT = Date.now();
      if (nowT - sT > 400) { sTarget = scrollableAt(document.elementFromPoint(x, y)); sT = nowT; }   // cached: no layout work per message
      const t = sTarget;
      const o = { top: px, left: 0, behavior: 'instant' };   // ignore smooth-scroll lag
      if (t) t.scrollBy(o); else window.scrollBy(o);
    }
  });
}
