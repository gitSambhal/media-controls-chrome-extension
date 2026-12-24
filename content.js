(() => {
  const STEP = 0.25, MIN = 0.25, MAX = 16, SKIP = 10;
  const media = new WeakMap(); // element -> { id, loadedAt, changed, fixes, fixWindow, adopt }
  const live = new Set(); // elements in the page now
  const roots = new WeakSet();
  let nextId = 1;
  let speed = null; // null = the user did not choose a speed, so leave the site alone
  let off = {};
  let ready = false;
  let lastGesture = 0;
  let pressedAt = 0; // when the pointer went down, 0 while it is up
  let hovered = null;
  let pointer = null; // last pointer position, null when it left the page
  let lastMove = null; // for the report
  let sleep = { at: 0, min: 0 }; // shared by all tabs
  let sleepTimeout = 0;
  let back = 1; // the speed to go back to after a toggle key
  let skipping = null; // the player where V started the top speed

  // Settings are per top-level site, so iframes use the host of the top page.
  const host = (() => {
    const origins = location.ancestorOrigins;
    if (!origins?.length) return location.hostname;
    try { return new URL(origins[origins.length - 1]).hostname; } catch { return location.hostname; }
  })();
  const isYouTube = /(^|\.)youtube\.com$/.test(location.hostname);
  // Both have their own items over the video. The path changes without a reload.
  const onShorts = () => isYouTube && location.pathname.startsWith('/shorts');
  // After the extension reloads, this old copy stays in the tab without access to Chrome.
  const alive = () => !!chrome.runtime?.id;
  const enabled = () => ready && alive() && !off[host];

  // ---------- discovery ----------
  const shadowOf = (el) => {
    if (!(el instanceof HTMLElement)) return null;
    try { return chrome.dom.openOrClosedShadowRoot(el); } catch { return el.shadowRoot; }
  };

  function scan(node) {
    if (node instanceof HTMLMediaElement) add(node);
    if (node instanceof Element) {
      const root = shadowOf(node);
      if (root) watch(root);
    }
    node.querySelectorAll?.('*').forEach((el) => {
      if (el instanceof HTMLMediaElement) add(el);
      const root = shadowOf(el);
      if (root) watch(root);
    });
  }

  function watch(root) {
    if (!roots.has(root)) {
      roots.add(root);
      new MutationObserver((records) => {
        for (const r of records) r.addedNodes.forEach((n) => n.nodeType === 1 && scan(n));
      }).observe(root, { childList: true, subtree: true });
    }
    scan(root);
  }

  function add(el) {
    live.add(el);
    if (media.has(el)) return apply(el);
    media.set(el, { id: nextId++, loadedAt: 0, changed: false, fixes: 0, fixWindow: 0 });
    el.addEventListener('loadstart', () => {
      clearTimeout(media.get(el).adopt); // the site reset the rate for a new video
      media.get(el).loadedAt = Date.now();
      resetView(el); // sites reuse one element for the next video
      endSkip(el);
      media.get(el).frame = 0;
    });
    el.addEventListener('emptied', () => {
      clearTimeout(media.get(el).adopt);
      media.get(el).resume = undefined;
    });
    el.addEventListener('loadedmetadata', () => apply(el));
    el.addEventListener('ended', () => endSkip(el));
    el.addEventListener('durationchange', () => apply(el));
    el.addEventListener('timeupdate', () => Date.now() - (media.get(el).savedAt || 0) > 5000 && save(el));
    el.addEventListener('pause', () => save(el));
    if (el instanceof HTMLVideoElement) el.addEventListener('playing', () => measureFrame(el));
    el.addEventListener('play', () => apply(el));
    el.addEventListener('ratechange', () => onRateChange(el));
    if (el instanceof HTMLAudioElement) {
      for (const type of ['playing', 'pause', 'ratechange']) el.addEventListener(type, refreshAudio);
    }
    apply(el);
  }

  const list = () => {
    for (const el of live) if (!el.isConnected) live.delete(el);
    return [...live];
  };

  // ---------- speed ----------
  const holding = () => pressedAt > 0 && Date.now() - pressedAt > 200; // a click is shorter
  function apply(el) {
    if (!alive()) return; // leave the speed as it is
    if (!enabled()) return restoreOne(el);
    resume(el);
    if (speed === null || el.playbackRate === speed || holding()) return;
    media.get(el).changed = true;
    el.defaultPlaybackRate = speed;
    el.playbackRate = speed;
  }

  function onRateChange(el) {
    const info = media.get(el);
    const rate = el.playbackRate;
    // Rate 0 means buffering. A held pointer means a temporary speed, such as YouTube hold for 2x.
    if (!enabled() || rate === speed || rate === 0 || holding()) return;
    if (speed === null && rate === 1) return;
    const now = Date.now();
    // A change just after a click or key press comes from the site's own speed menu.
    if (now - lastGesture < 1000 && now - info.loadedAt > 1500) {
      clearTimeout(info.adopt);
      info.adopt = setTimeout(() => el.playbackRate === rate && setSpeed(rate), 300);
      return;
    }
    if (now - info.fixWindow > 1000) Object.assign(info, { fixWindow: now, fixes: 0 });
    if (info.fixes++ < 10) apply(el); // stop if the site fights back in a loop
  }

  function setSpeed(value) {
    if (!alive()) return hide();
    speed = Math.min(MAX, Math.max(MIN, Math.round(value * 100) / 100));
    list().forEach(apply);
    chrome.storage.local.set({ speed });
    paint();
  }
  const currentSpeed = (el) => speed ?? el?.playbackRate ?? 1;
  // Steps of 0.25 up to 4x, then steps of 1.
  const faster = (el) => setSpeed(currentSpeed(el) + (currentSpeed(el) >= 4 ? 1 : STEP));
  const slower = (el) => setSpeed(currentSpeed(el) - (currentSpeed(el) > 4 ? 1 : STEP));
  // One key goes to a set speed, the same key goes back.
  function toggleSpeed(el, target) {
    const now = currentSpeed(el);
    if (now === target) {
      setSpeed(back === target ? 1 : back);
    } else {
      if (now !== 2 && now !== MAX) {
        back = now;
        if (alive()) chrome.storage.local.set({ back });
      }
      setSpeed(target);
    }
    skipping = speed === MAX ? el : null;
  }
  // The top speed is for getting past something, such as an ad. It ends with that video.
  function endSkip(el) {
    if (skipping !== el) return;
    skipping = null;
    if (speed === MAX) setSpeed(back === MAX ? 1 : back);
  }

  function restore() {
    list().forEach(restoreOne);
  }
  function restoreOne(el) {
    const info = media.get(el);
    resetView(el);
    if (!info.changed) return;
    info.changed = false;
    el.defaultPlaybackRate = 1;
    el.playbackRate = 1;
  }

  // ---------- actions ----------
  const toggle = (el) => (el.paused ? el.play().catch(() => {}) : el.pause());
  function skip(el, seconds) {
    const end = Number.isFinite(el.duration) ? el.duration : Infinity;
    el.currentTime = Math.min(end, Math.max(0, el.currentTime + seconds));
  }
  function setVolume(el, v) {
    el.volume = v;
    el.muted = v === 0;
  }
  async function pip(el) {
    if (document.pictureInPictureElement === el) return document.exitPictureInPicture();
    el.disablePictureInPicture = false;
    await el.requestPictureInPicture().catch(() => {});
  }
  async function fullscreen(el) {
    if (document.fullscreenElement) return document.exitFullscreen();
    // Our overlay does not show in fullscreen, so use the native controls there.
    const hadControls = el.controls;
    el.controls = true;
    try {
      await el.requestFullscreen();
      document.addEventListener('fullscreenchange', function done() {
        if (document.fullscreenElement) return;
        el.controls = hadControls;
        document.removeEventListener('fullscreenchange', done);
      });
    } catch {
      el.controls = hadControls;
    }
  }

  // ---------- frame step ----------
  // Reads the length of one frame from two frames on screen.
  function measureFrame(el) {
    const info = media.get(el);
    // Above 1x the browser drops frames, which makes a frame look longer than it is.
    if (info.frame || el.playbackRate > 1 || !el.requestVideoFrameCallback) return;
    el.requestVideoFrameCallback((_, a) => el.requestVideoFrameCallback((__, b) => {
      const length = (b.mediaTime - a.mediaTime) / (b.presentedFrames - a.presentedFrames);
      if (length > 1 / 130 && length < 1 / 10) info.frame = length;
    }));
  }
  function stepFrame(el, direction) {
    el.pause();
    skip(el, direction * (media.get(el).frame || 1 / 30));
  }

  // ---------- zoom, rotate, flip ----------
  // Uses the separate scale and rotate properties, so the site's own transform stays.
  const VIEW_PROPS = ['scale', 'rotate', 'transform-origin', 'clip-path'];
  function setView(el, change) {
    const info = media.get(el);
    const view = info.view || {
      zoom: 1, turn: 0, flip: false,
      saved: VIEW_PROPS.map((p) => [p, el.style.getPropertyValue(p), el.style.getPropertyPriority(p)]),
    };
    Object.assign(view, change(view));
    info.view = view;
    if (view.zoom === 1 && view.turn === 0 && !view.flip) return resetView(el);
    if (!view.sizes) {
      view.sizes = new ResizeObserver(() => drawView(el));
      view.sizes.observe(el);
    }
    drawView(el);
  }
  function drawView(el) {
    const view = media.get(el).view;
    const w = el.offsetWidth, h = el.offsetHeight;
    if (!view || !w || !h) return;
    const side = view.turn % 180 !== 0;
    const s = view.zoom * (side ? Math.min(w / h, h / w) : 1); // a turned picture must fit the box
    // The flip is left to right on screen, also when the picture is on its side.
    const x = view.flip && !side ? -s : s, y = view.flip && side ? -s : s;
    // Cut off what would spill out of the player.
    const cutX = (w - Math.min(w, (side ? h : w) / s)) / 2;
    const cutY = (h - Math.min(h, (side ? w : h) / s)) / 2;
    css(el, { scale: `${x} ${y}`, rotate: `${view.turn}deg`, 'transform-origin': 'center', 'clip-path': `inset(${cutY}px ${cutX}px)` });
  }
  function resetView(el) {
    const info = media.get(el);
    if (!info?.view) return;
    info.view.sizes?.disconnect();
    for (const [name, value, priority] of info.view.saved) {
      if (value) el.style.setProperty(name, value, priority);
      else el.style.removeProperty(name);
    }
    info.view = null;
  }
  // The box of the player. A zoomed or turned video reports a different box.
  function boxOf(el) {
    const r = el.getBoundingClientRect();
    if (!media.get(el)?.view) return r;
    const width = el.offsetWidth, height = el.offsetHeight;
    const left = r.left + r.width / 2 - width / 2, top = r.top + r.height / 2 - height / 2;
    return { left, top, width, height, right: left + width, bottom: top + height };
  }

  // ---------- resume position ----------
  // Long videos only. The storage name is a hash, so storage holds no page addresses.
  function slotOf(el) {
    if (!(el instanceof HTMLVideoElement) || !Number.isFinite(el.duration) || el.duration < 300 || chrome.extension?.inIncognitoContext) return null;
    let id;
    if (isYouTube) {
      const v = new URLSearchParams(location.search).get('v');
      if (location.pathname !== '/watch' || !v) return null;
      id = `youtube ${v}`;
    } else {
      const query = new URLSearchParams(location.search);
      query.delete('t');
      id = `${location.hostname}${location.pathname}?${query}`;
    }
    let hash = 2166136261;
    for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
    return `r:${(hash >>> 0).toString(36)}`;
  }
  function resume(el) {
    const info = media.get(el);
    if (info.resume) return;
    const slot = slotOf(el);
    if (!slot) return;
    const duration = el.duration;
    const state = (info.resume = { slot, ready: false });
    chrome.storage.local.get(slot).then((stored) => {
      if (info.resume !== state || !enabled()) return;
      state.ready = true;
      const last = stored[slot];
      // A different length means a different video, such as an ad. A site that
      // already moved, or a time in the address, wins over the saved position.
      if (!last || Math.abs(last.d - duration) > 2 || last.t > duration - 30) return;
      if (el.currentTime > 5 || /[?&#]t=/.test(location.href)) return;
      el.currentTime = last.t;
      if (onScreen(el)) {
        show(el, 4000);
        ui.resumed = { el, until: Date.now() + 4000, at: last.t };
        paint();
      }
    });
  }
  function save(el) {
    const info = media.get(el);
    if (!alive() || !enabled() || !info.resume?.ready || info.resume.slot !== slotOf(el)) return;
    info.savedAt = Date.now();
    const { currentTime: t, duration: d } = el;
    if (t > d - 30) chrome.storage.local.remove(info.resume.slot);
    else if (t > 30) chrome.storage.local.set({ [info.resume.slot]: { t, d, at: Date.now() } });
  }
  async function prune() {
    const all = await chrome.storage.local.get(null);
    const old = Object.keys(all).filter((k) => k.startsWith('r:')).sort((a, b) => all[b].at - all[a].at).slice(200);
    if (old.length) chrome.storage.local.remove(old);
  }

  // ---------- sleep timer ----------
  const sleepLeft = () => Math.max(0, Math.ceil((sleep.at - Date.now()) / 60000));
  function nextSleep() {
    if (!alive()) return;
    const min = { 0: 15, 15: 30, 30: 60, 60: 0 }[sleepLeft() ? sleep.min : 0];
    armSleep({ at: min ? Date.now() + min * 60000 : 0, min });
    chrome.storage.local.set({ sleep });
  }
  function armSleep(value) {
    sleep = value || { at: 0, min: 0 };
    clearTimeout(sleepTimeout);
    if (sleep.at > Date.now()) {
      sleepTimeout = setTimeout(() => enabled() && list().forEach((el) => el.pause()), sleep.at - Date.now());
    }
  }

  // ---------- overlay ----------
  const fmt = (s) => {
    if (s === Infinity) return 'live';
    if (!Number.isFinite(s)) return '0:00';
    const t = Math.floor(s), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60;
    const ss = String(t % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  };

  let ui = null;
  const css = (el, props) => {
    for (const [name, value] of Object.entries(props)) el.style.setProperty(name, value, 'important');
  };
  const ICONS = {
    play: 'M7 5l12 7-12 7z', pause: 'M8 5v14M16 5v14',
    back: 'M11 6l-7 6 7 6M20 6l-7 6 7 6', fwd: 'M13 6l7 6-7 6M4 6l7 6-7 6',
    sound: 'M4 9v6h4l5 4V5L8 9zM17 8a6 6 0 010 8', mute: 'M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6',
    loop: 'M4 12a6 6 0 016-6h9M16 3l3 3-3 3M20 12a6 6 0 01-6 6H5M8 21l-3-3 3-3',
    pip: 'M3 5h18v14H3zM12 12h6v4h-6z', full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
    more: 'M5 12h.01M12 12h.01M19 12h.01', prev: 'M16 6l-6 6 6 6M6 5v14', next: 'M8 6l6 6-6 6M18 5v14',
    zoomOut: 'M10 4a6 6 0 100 12 6 6 0 100-12M15 15l5 5M7 10h6', zoomIn: 'M10 4a6 6 0 100 12 6 6 0 100-12M15 15l5 5M7 10h6M10 7v6',
    rotate: 'M19 12a7 7 0 11-2-5M18 3v5h-5', flip: 'M12 3v18M8 7l-5 5 5 5zM16 7l5 5-5 5z',
    sleep: 'M20 14A8 8 0 1110 4a7 7 0 0010 10z',
  };
  // Built node by node: some pages forbid HTML strings.
  function drawIcon(button, name) {
    if (button.dataset.icon === name) return;
    button.dataset.icon = name;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    button.replaceChildren(svg);
  }

  // A speed badge first. A click on it opens or closes the side buttons and the timeline.
  function buildUi() {
    const hostEl = document.createElement('div');
    hostEl.id = 'mcx-overlay';
    hostEl.popover = 'manual';
    hostEl.style.cssText = 'all:initial !important';
    css(hostEl, { position: 'fixed', 'z-index': '2147483647', display: 'none', 'pointer-events': 'none' });
    const root = hostEl.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .wrap{position:relative;width:100%;height:100%;color:#fff;font:12px/1 system-ui,sans-serif}
      .rail,.dock{position:absolute;box-sizing:border-box;pointer-events:auto;text-shadow:0 1px 2px #0008;
        background:rgba(28,30,38,.36);border:1px solid #ffffff38;box-shadow:0 8px 30px #0003;
        backdrop-filter:blur(18px) saturate(1.6)}
      .rail{top:10px;right:10px;display:flex;flex-direction:column;gap:4px;
        padding:3px;border-radius:21px}
      button{all:unset;direction:ltr;box-sizing:border-box;cursor:pointer;display:grid;place-items:center;width:34px;height:34px;
        border-radius:99px;font-weight:700;font-variant-numeric:tabular-nums;transition:background .15s,scale .1s}
      button:hover,button.on{background:#ffffff38}
      button:active{scale:.9}
      button:focus-visible,.slider:has(input:focus-visible){outline:2px solid #2d9cff}
      .rate,.rate:hover{background:#fff;color:#15171c;font-size:11px;text-shadow:none}
      svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;
        filter:drop-shadow(0 1px 1px #0008)}
      .dock{left:8px;right:56px;bottom:8px;display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;
        gap:4px 8px;padding:6px 12px;border-radius:18px}
      .slider{position:relative;height:18px;border-radius:6px}
      .slider input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
      .track,.fill{position:absolute;left:0;top:50%;translate:0 -50%;height:4px;border-radius:99px;
        pointer-events:none;transition:height .15s}
      .track{width:100%;background:#ffffff47}
      .fill{width:var(--p,0%);background:#fff}
      .dot{position:absolute;left:var(--p,0%);top:50%;translate:-50% -50%;width:13px;height:13px;border-radius:50%;
        background:#fff;scale:0;pointer-events:none;transition:scale .15s;box-shadow:0 1px 4px #0006}
      .slider:hover .dot{scale:1}
      .slider:hover :is(.track,.fill){height:7px}
      .tip{position:absolute;bottom:22px;translate:-50% 0;padding:3px 7px;border-radius:6px;background:#000c;
        font-size:11px;opacity:0;pointer-events:none}
      .seek{flex:1 1 100%;min-width:0}
      .seek:hover .tip{opacity:1}
      .time{margin-right:auto;font-variant-numeric:tabular-nums}
      .vol{width:64px}
      .presets{display:flex;gap:2px}
      .presets button{width:auto;min-width:32px;height:24px;padding:0 6px}
      .presets button.on{background:#fff;color:#15171c;text-shadow:none}
      .wrap:not(.open) .dock,.wrap:not(.open) .rail>:not(.rate){display:none}
      .wrap.shorts .rail{top:64px}
      .wrap.shorts .dock{bottom:130px}
      .wrap.youtube .dock{bottom:84px}
      .wrap.compact .rail{gap:2px}
      .wrap.compact .rail button{width:29px;height:29px}
      .wrap.row .rail{flex-direction:row;flex-wrap:wrap;direction:rtl;justify-content:flex-start;max-width:calc(100% - 16px);right:8px}
      .wrap.row .dock{right:8px}
      .wrap.row .rail button{width:27px;height:27px}
      .wrap.tiny .dock>:is(.time,.vol,.presets){display:none}
      .extra{display:none;flex:1 1 100%;flex-wrap:wrap;justify-content:center;gap:2px}
      .extra button{width:auto;min-width:28px;height:28px;padding:0 3px;font-size:11px}
      .wrap.more .extra{display:flex}
      .wrap.more .rail>:not(.rate):not([data-name="more"]):not([data-name="play"]){display:none}
      .wrap.more .dock{right:8px;padding:4px 6px}
      .wrap.more .dock>:not(.extra){display:none}
      .note{position:absolute;top:10px;left:10px;display:flex;align-items:center;gap:8px;padding:4px 4px 4px 10px;
        border-radius:99px;background:rgba(28,30,38,.72);pointer-events:auto}
      .note button{width:auto;height:24px;padding:0 8px;background:#ffffff38}
      [hidden]{display:none!important}`;
    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    const rail = document.createElement('div');
    rail.className = 'rail';
    const dock = document.createElement('div');
    dock.className = 'dock';
    const note = document.createElement('div');
    note.className = 'note';
    note.hidden = true;
    const extra = document.createElement('span');
    extra.className = 'extra';
    dock.append(extra);
    wrap.append(rail, dock, note);
    root.append(style, wrap);

    const button = (name, content, title, onClick, parent = rail) => {
      const b = document.createElement('button');
      b.dataset.name = name;
      b.title = title;
      b.setAttribute('aria-label', title);
      if (ICONS[content]) drawIcon(b, content);
      else b.textContent = content;
      b.addEventListener('click', () => ui.el && (onClick(ui.el), paint()));
      // A mouse click must not take focus, or the page stops getting the user's keys.
      b.addEventListener('mousedown', (e) => e.preventDefault());
      parent.append(b);
      return b;
    };
    const range = (name, max, onInput) => {
      const box = part('div', `slider ${name}`, dock);
      part('span', 'track', box);
      part('span', 'fill', box);
      part('span', 'dot', box);
      const i = part('input', '', box);
      i.type = 'range';
      i.min = 0;
      i.max = max;
      i.step = 'any';
      i.setAttribute('aria-label', name);
      i.addEventListener('input', () => ui.el && (onInput(ui.el, Number(i.value)), paint()));
      i.addEventListener('pointerup', () => i.blur());
      return i;
    };

    const part = (tag, cls, parent) => {
      const node = document.createElement(tag);
      node.className = cls;
      parent.append(node);
      return node;
    };
    const c = {};
    c.rate = button('rate', '1×', 'Show or hide controls', () => expand(!ui.wrap.classList.contains('open')));
    c.rate.setAttribute('aria-expanded', 'false');
    c.rate.className = 'rate';
    button('faster', '+', 'Faster (D)', faster).className = 'step';
    button('slower', '−', 'Slower (S)', slower).className = 'step';
    c.play = button('play', 'play', 'Play or pause', toggle);
    button('back', 'back', 'Back 10 seconds (Z)', (el) => skip(el, -SKIP));
    button('fwd', 'fwd', 'Forward 10 seconds (X)', (el) => skip(el, SKIP));
    c.mute = button('mute', 'sound', 'Mute', (el) => (el.muted = !el.muted));
    button('pip', 'pip', 'Picture-in-picture', pip);
    button('full', 'full', 'Fullscreen', fullscreen);
    button('more', 'more', 'More: frame step, zoom, rotate, loop, sleep timer', () => ui.wrap.classList.toggle('more'));

    // Less used controls. They take the place of the timeline, so nothing more covers the video.
    button('prev', 'prev', 'Previous frame', (el) => stepFrame(el, -1), extra);
    button('next', 'next', 'Next frame', (el) => stepFrame(el, 1), extra);
    const zoom = (by) => (el) => setView(el, (v) => ({ zoom: Math.min(3, Math.max(1, v.zoom + by)) }));
    button('zoomOut', 'zoomOut', 'Zoom out', zoom(-0.25), extra);
    button('zoomIn', 'zoomIn', 'Zoom in', zoom(0.25), extra);
    button('rotate', 'rotate', 'Rotate', (el) => setView(el, (v) => ({ turn: (v.turn + 90) % 360 })), extra);
    button('flip', 'flip', 'Flip', (el) => setView(el, (v) => ({ flip: !v.flip })), extra);
    c.loop = button('loop', 'loop', 'Loop', (el) => (el.loop = !el.loop), extra);
    c.sleep = button('sleep', 'sleep', 'Sleep timer: off, 15, 30, 60 minutes', nextSleep, extra);
    c.reset = button('reset', 'Reset', 'Remove zoom, rotate and flip', resetView, extra);
    c.more = rail.querySelector('[data-name="more"]');
    c.noteText = part('span', '', note);
    button('restart', 'Start over', 'Start over', (el) => {
      el.currentTime = 0;
      ui.resumed = null;
      const slot = media.get(el).resume?.slot;
      if (slot && alive()) chrome.storage.local.remove(slot); // or a reload jumps back
    }, note);

    c.seek = range('seek', 1000, (el, v) => {
      if (Number.isFinite(el.duration)) el.currentTime = (v / 1000) * el.duration;
    });
    const tip = part('span', 'tip', c.seek.parentNode);
    c.seek.addEventListener('pointermove', (e) => {
      const r = c.seek.getBoundingClientRect();
      const at = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      tip.style.left = `${at * 100}%`;
      tip.textContent = ui.el ? fmt(at * ui.el.duration) : '';
    });
    c.time = part('span', 'time', dock);
    c.vol = range('vol', 1, setVolume);
    const presets = document.createElement('span');
    presets.className = 'presets';
    dock.append(presets);
    c.presets = [1, 1.5, 2].map((v) => {
      const b = button(`p${v}`, `${v}×`, `Speed ${v}x`, () => setSpeed(v), presets);
      b.dataset.speed = v;
      return b;
    });

    // Keep our clicks away from the page, or a click opens a post or pauses the video.
    for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'keydown', 'keyup']) {
      hostEl.addEventListener(type, (e) => e.stopPropagation());
    }
    ui = { hostEl, wrap, rail, dock, note, c, el: null, frame: 0, held: false, flashUntil: 0 };
    hostEl.addEventListener('pointerenter', () => (ui.held = true));
    hostEl.addEventListener('pointerleave', () => (ui.held = false));
  }

  function expand(open) {
    ui.wrap.classList.toggle('open', open);
    if (!open) ui.wrap.classList.remove('more');
    ui.c.rate.setAttribute('aria-expanded', String(open));
  }

  // In fullscreen, only the content of the fullscreen element shows.
  function mount() {
    let full = document.fullscreenElement;
    while (full && shadowOf(full)?.fullscreenElement) full = shadowOf(full).fullscreenElement;
    const parent = full && !(full instanceof HTMLMediaElement) ? full : document.documentElement;
    if (ui.hostEl.parentNode !== parent) parent.append(ui.hostEl);
    // The top layer is always placed against the screen. A plain fixed element is not,
    // when the page puts a transform or similar on an ancestor (Reddit feeds do this).
    if (!ui.hostEl.matches(':popover-open')) ui.hostEl.showPopover();
  }

  // The bar stays while the pointer is on the video. A key press shows it for a short time.
  function wanted(el) {
    if (ui.held || Date.now() < ui.flashUntil) return true;
    if (!pointer) return false;
    const r = boxOf(el);
    return pointer.x >= r.left && pointer.x <= r.right && pointer.y >= r.top && pointer.y <= r.bottom;
  }

  function show(el, flash = 0) {
    if (!ui) buildUi();
    mount();
    ui.el = el;
    ui.flashUntil = Date.now() + flash;
    css(ui.hostEl, { display: 'block' });
    cancelAnimationFrame(ui.frame);
    (function follow() {
      if (!ui.el) return;
      if (!ui.el.isConnected || !enabled() || !wanted(ui.el)) return hide();
      mount();
      paint();
      ui.frame = requestAnimationFrame(follow);
    })();
  }
  function hide() {
    if (!ui) return;
    cancelAnimationFrame(ui.frame);
    ui.el = null;
    ui.held = false;
    expand(false);
    css(ui.hostEl, { display: 'none' });
  }

  // Some pages shift fixed elements (Reddit feeds do). Place the bar, measure where
  // it landed, and correct by the difference.
  let shift = { x: 0, y: 0 };
  function moveTo(x, y) {
    css(ui.hostEl, { left: `${x - shift.x}px`, top: `${y - shift.y}px` });
    const got = ui.hostEl.getBoundingClientRect();
    if (Math.abs(got.left - x) < 1 && Math.abs(got.top - y) < 1) return;
    shift = { x: shift.x + got.left - x, y: shift.y + got.top - y };
    css(ui.hostEl, { left: `${x - shift.x}px`, top: `${y - shift.y}px` });
  }

  function paint() {
    const el = ui?.el;
    if (!el) return;
    const { c, hostEl, wrap, rail, dock } = ui;
    // Cover the part of the video that is on screen. Only our buttons take the pointer.
    const r = boxOf(el);
    const left = Math.max(0, r.left), top = Math.max(0, r.top);
    const width = Math.max(220, Math.min(r.right, innerWidth) - left);
    const height = Math.max(120, Math.min(r.bottom, innerHeight) - top);
    wrap.classList.toggle('shorts', onShorts());
    wrap.classList.toggle('youtube', isYouTube && !onShorts()); // stay above YouTube's bar
    css(hostEl, { width: `${width}px`, height: `${height}px` });
    moveTo(left, top);
    // The side column sits beside the timeline. A video too short for one column gets
    // a row along the top instead, because more columns would run under the timeline.
    const room = height - (onShorts() ? 64 : 10) - 8;
    wrap.classList.toggle('row', room < 10 * 31 + 6);
    wrap.classList.toggle('compact', room < 10 * 38);
    wrap.classList.toggle('tiny', height < 170);

    const rate = `${+el.playbackRate.toFixed(2)}×`;
    if (c.rate.textContent !== rate) c.rate.textContent = rate;
    c.presets.forEach((b) => b.classList.toggle('on', el.playbackRate === Number(b.dataset.speed)));
    drawIcon(c.play, el.paused ? 'play' : 'pause');
    drawIcon(c.mute, el.muted || el.volume === 0 ? 'mute' : 'sound');
    c.loop.classList.toggle('on', el.loop);
    const view = media.get(el).view, minutes = sleepLeft();
    c.reset.hidden = !view;
    c.more.classList.toggle('on', wrap.classList.contains('more') || !!view || minutes > 0);
    if (!minutes) drawIcon(c.sleep, 'sleep');
    else if (c.sleep.textContent !== `${minutes}m`) {
      c.sleep.dataset.icon = '';
      c.sleep.textContent = `${minutes}m`;
    }
    const resumed = ui.resumed?.el === el && Date.now() < ui.resumed.until ? ui.resumed : null;
    ui.note.hidden = !resumed;
    if (resumed) c.noteText.textContent = `Resumed at ${fmt(resumed.at)}`;
    c.time.textContent = `${fmt(el.currentTime)} / ${fmt(el.duration)}`;
    c.seek.disabled = !Number.isFinite(el.duration);
    c.seek.value = el.duration ? (el.currentTime / el.duration) * 1000 || 0 : 0;
    c.vol.value = el.muted ? 0 : el.volume;
    c.seek.parentNode.style.setProperty('--p', `${c.seek.value / 10}%`);
    c.vol.parentNode.style.setProperty('--p', `${c.vol.value * 100}%`);
  }

  // ---------- audio badge ----------
  // Audio has no picture to sit on, so a badge shows in the page corner while it plays.
  let audioUi = null;

  // Very short sounds are notifications, not something to speed up.
  const audible = (el) =>
    el instanceof HTMLAudioElement && !el.paused && !el.muted && el.volume > 0 && !(el.duration <= 3);

  function buildAudioUi() {
    const hostEl = document.createElement('div');
    hostEl.id = 'mcx-audio';
    hostEl.popover = 'manual';
    hostEl.style.cssText = 'all:initial !important';
    css(hostEl, { position: 'fixed', right: '16px', bottom: '90px', 'z-index': '2147483647', display: 'none' });
    const root = hostEl.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .pill{display:flex;align-items:center;gap:4px;padding:3px;border-radius:99px;background:rgba(28,30,38,.62);
        border:1px solid #ffffff38;backdrop-filter:blur(18px) saturate(1.6);color:#fff;
        font:700 12px/1 system-ui,sans-serif;text-shadow:0 1px 2px #0008;box-shadow:0 4px 18px #0004}
      button{all:unset;box-sizing:border-box;cursor:pointer;display:grid;place-items:center;min-width:32px;height:32px;
        padding:0 6px;border-radius:99px}
      button:hover{background:#ffffff38}
      button:focus-visible{outline:2px solid #2d9cff}
      .rate,.rate:hover,button.on{background:#fff;color:#15171c;text-shadow:none}
      svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
      .pill:not(.open)>:not(.rate){display:none}`;
    const pill = document.createElement('div');
    pill.className = 'pill';
    root.append(style, pill);
    const button = (name, text, title, onClick) => {
      const b = document.createElement('button');
      b.dataset.name = name;
      b.textContent = text;
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('click', () => audioUi.el && (onClick(audioUi.el), paintAudio()));
      b.addEventListener('mousedown', (e) => e.preventDefault()); // do not take focus
      pill.append(b);
      return b;
    };
    const c = {};
    c.play = button('play', '', 'Play or pause', toggle);
    button('slower', '−', 'Slower (S)', slower);
    c.presets = [1, 1.5, 2].map((v) => {
      const b = button(`p${v}`, `${v}×`, `Speed ${v}x`, () => setSpeed(v));
      b.dataset.speed = v;
      return b;
    });
    button('faster', '+', 'Faster (D)', faster);
    c.rate = button('rate', '1×', 'Show or hide speed controls', () => pill.classList.toggle('open'));
    c.rate.className = 'rate';
    for (const type of ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keydown', 'keyup']) {
      hostEl.addEventListener(type, (e) => e.stopPropagation());
    }
    audioUi = { hostEl, pill, c, el: null, timer: 0, until: 0, held: false };
    hostEl.addEventListener('pointerenter', () => (audioUi.held = true));
    hostEl.addEventListener('pointerleave', () => (audioUi.held = false));
  }

  function paintAudio() {
    const el = audioUi?.el;
    if (!el) return;
    const { c } = audioUi;
    const rate = `${+el.playbackRate.toFixed(2)}×`;
    if (c.rate.textContent !== rate) c.rate.textContent = rate;
    c.presets.forEach((b) => b.classList.toggle('on', el.playbackRate === Number(b.dataset.speed)));
    drawIcon(c.play, el.paused ? 'play' : 'pause');
  }

  function refreshAudio() {
    const playing = enabled() ? list().find(audible) : null;
    if (playing) {
      if (!audioUi) buildAudioUi();
      Object.assign(audioUi, { el: playing, until: Date.now() + 5000 }); // stays a while after a pause
    }
    if (!audioUi) return;
    const show = enabled() && audioUi.el?.isConnected && (audioUi.held || Date.now() < audioUi.until);
    if (show) {
      if (!audioUi.hostEl.isConnected) document.documentElement.append(audioUi.hostEl);
      css(audioUi.hostEl, { display: 'block' });
      if (!audioUi.hostEl.matches(':popover-open')) audioUi.hostEl.showPopover();
      paintAudio();
      audioUi.timer ||= setInterval(refreshAudio, 500);
    } else {
      clearInterval(audioUi.timer);
      Object.assign(audioUi, { timer: 0, held: false });
      audioUi.pill.classList.remove('open');
      css(audioUi.hostEl, { display: 'none' });
    }
  }

  // ---------- pointer and keyboard ----------
  // A shadow root that arrives in the page's HTML raises no mutation record.
  // If no video is known under the pointer, look for one there.
  let lastLook = 0;
  function lookAt(x, y) {
    if (Date.now() - lastLook < 500) return;
    lastLook = Date.now();
    for (const el of document.elementsFromPoint(x, y)) {
      if (el !== document.body && el !== document.documentElement) scan(el);
    }
  }

  // Sites put layers over their videos, so test the pointer against each video's box.
  function videoAt(x, y) {
    let best = null, bestArea = Infinity;
    for (const el of list()) {
      if (!(el instanceof HTMLVideoElement)) continue;
      const r = boxOf(el);
      if (r.width < 120 || r.height < 80) continue;
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      if (getComputedStyle(el).visibility === 'hidden') continue;
      if (r.width * r.height < bestArea) [best, bestArea] = [el, r.width * r.height];
    }
    return best;
  }

  addEventListener('pointermove', (e) => {
    if (!enabled()) return;
    pointer = { x: e.clientX, y: e.clientY };
    if (ui && e.composedPath().includes(ui.hostEl)) return;
    hovered = videoAt(e.clientX, e.clientY);
    if (!hovered) {
      lookAt(e.clientX, e.clientY);
      hovered = videoAt(e.clientX, e.clientY);
    }
    lastMove = { at: Date.now(), picked: !!hovered };
    if (hovered) show(hovered);
  }, { capture: true, passive: true });

  // No element to go to means the pointer left the window or frame.
  addEventListener('mouseout', (e) => !e.relatedTarget && (pointer = null), true);

  for (const type of ['pointerup', 'pointercancel', 'blur']) {
    addEventListener(type, (e) => {
      if (type === 'blur' && e.target !== window) return;
      // After a long press the site puts back its own rate. That is not a choice by the user.
      if (pressedAt) lastGesture = Date.now() - pressedAt > 400 ? 0 : Date.now();
      pressedAt = 0;
    }, true);
  }

  for (const type of ['pointerdown', 'keydown']) {
    addEventListener(type, (e) => {
      if (!e.isTrusted) return;
      // Our own controls set the speed directly, and our shortcut keys are not site menus.
      if (e.composedPath().some((n) => n.id === 'mcx-overlay' || n.id === 'mcx-audio')) return;
      lastGesture = Date.now();
      if (type === 'pointerdown') pressedAt = Date.now();
    }, true);
  }

  function isTyping(e) {
    let t = e.composedPath()[0];
    while (t instanceof Element) {
      if (t.isContentEditable || t.matches('textarea,select,[role="textbox"],[role="combobox"]')) return true;
      if (t instanceof HTMLInputElement && !/^(range|checkbox|radio|button|submit|reset)$/.test(t.type)) return true;
      t = shadowOf(t)?.activeElement; // focus inside a closed shadow root
    }
    return false;
  }

  function keyTarget() {
    if (hovered?.isConnected) return hovered;
    const playing = list().filter((el) => !el.paused && !el.muted);
    const pool = playing.length ? playing : list().filter((el) => !el.paused);
    const area = (el) => el.offsetWidth * el.offsetHeight;
    return pool.sort((a, b) => area(b) - area(a))[0] || null;
  }

  const keys = {
    s: slower,
    d: faster,
    g: (el) => toggleSpeed(el, 2),
    v: (el) => toggleSpeed(el, MAX),
    r: () => setSpeed(1),
    z: (el) => skip(el, -SKIP),
    x: (el) => skip(el, SKIP),
  };
  const swallowed = new Set();
  const consume = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };

  addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    if (!enabled() || !keys[key] || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.isComposing || isTyping(e)) return;
    const el = keyTarget();
    if (!el) return;
    consume(e);
    swallowed.add(key);
    if (e.repeat && (key === 'g' || key === 'v')) return; // a held key would flicker
    lastGesture = 0;
    keys[key](el);
    if (el instanceof HTMLVideoElement && el.offsetWidth) show(el, 1500);
  }, true);
  for (const type of ['keypress', 'keyup']) {
    addEventListener(type, (e) => {
      const key = e.key.toLowerCase();
      if (!swallowed.has(key)) return;
      consume(e);
      if (type === 'keyup') swallowed.delete(key);
    }, true);
  }

  // ---------- popup ----------
  const onScreen = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  const relevant = (el) =>
    (el.currentSrc || el.srcObject) && (!el.paused || (el.readyState > 0 && (el instanceof HTMLAudioElement || onScreen(el))));

  const commands = {
    toggle,
    back: (el) => skip(el, -SKIP),
    fwd: (el) => skip(el, SKIP),
    mute: (el) => (el.muted = !el.muted),
    volume: setVolume,
    seek: (el, v) => Number.isFinite(el.duration) && (el.currentTime = v * el.duration),
  };

  // What the extension sees on screen, for bug reports. Tag names and sizes only: no text, no full URLs.
  function report() {
    const lines = [];
    const visit = (root, path) => {
      for (const el of root.querySelectorAll('*')) {
        const tag = el.localName;
        const shadow = shadowOf(el);
        if (shadow && !el.id.startsWith('mcx-')) visit(shadow, `${path}${tag}#shadow>`);
        if (!/^(video|audio|iframe|canvas)$|player|gif/.test(tag) || !onScreen(el)) continue;
        const r = el.getBoundingClientRect();
        let line = `${path}${tag} ${Math.round(r.width)}x${Math.round(r.height)}`;
        if (el instanceof HTMLMediaElement) {
          const hit = videoAt(r.left + r.width / 2, r.top + r.height / 2);
          line += ` known=${media.has(el)} ready=${el.readyState} paused=${el.paused}`
            + ` visibility=${getComputedStyle(el).visibility} barPicks=${hit === el ? 'this' : hit ? 'other' : 'none'}`;
        }
        if (tag === 'iframe') {
          try { line += ` host=${new URL(el.src).hostname}`; } catch {}
        }
        lines.push(line);
      }
    };
    visit(document, '');
    lines.push(lastMove
      ? `pointer: last move ${Math.round((Date.now() - lastMove.at) / 1000)}s ago, video=${lastMove.picked}`
      : 'pointer: no move received');
    // Show the bar on the first video on screen and check whether it is really visible.
    const video = list().find((el) => el instanceof HTMLVideoElement && onScreen(el));
    if (video) {
      show(video, 1500);
      const r = ui.c.rate.getBoundingClientRect();
      const style = getComputedStyle(ui.hostEl);
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      lines.push(`bar: ${Math.round(r.width)}x${Math.round(r.height)} at ${Math.round(r.left)},${Math.round(r.top)}`
        + ` window=${innerWidth}x${innerHeight} display=${style.display} visibility=${style.visibility}`
        + ` opacity=${style.opacity} position=${style.position} shift=${Math.round(shift.y)} onTop=${top === ui.hostEl ? 'yes' : top?.localName}`);
    }
    return lines.slice(0, 60);
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'report') {
      const lines = report();
      if (lines.length || window === top) {
        chrome.runtime.sendMessage({ type: 'report-part', frame: location.hostname, lines }).catch(() => {});
      }
    }
    if (msg.type === 'command') {
      const el = list().find((m) => media.get(m).id === msg.id);
      if (el) commands[msg.name]?.(el, msg.value);
    }
    if (msg.type !== 'list') return;
    const items = list().filter(relevant).map((el) => ({
      id: media.get(el).id,
      kind: el instanceof HTMLVideoElement ? 'video' : 'audio',
      title: el.getAttribute('aria-label') || el.title || document.title || location.hostname,
      paused: el.paused,
      muted: el.muted,
      volume: el.volume,
      time: fmt(el.currentTime),
      length: fmt(el.duration),
      at: el.duration ? el.currentTime / el.duration || 0 : 0,
    }));
    if (items.length || window === top) {
      chrome.runtime.sendMessage({ type: 'media', host, items }).catch(() => {});
    }
  });

  // ---------- settings ----------
  addEventListener('mcx-found', (e) => {
    const node = e.composedPath()[0];
    if (node instanceof Node) scan(node);
  }, true);

  // Tells page-hook.js, which cannot read the settings itself.
  const syncKeepPlaying = () => document.documentElement?.toggleAttribute('data-mcx-keep', enabled());

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.sleep) armSleep(changes.sleep.newValue);
    if (changes.back) back = changes.back.newValue ?? 1; // other frames toggle too
    if (!changes.off && !changes.speed) return; // saved positions change often
    if (changes.off) off = changes.off.newValue || {};
    if (changes.speed) speed = changes.speed.newValue ?? null;
    syncKeepPlaying();
    refreshAudio();
    if (!enabled()) {
      restore();
      hide();
    } else {
      list().forEach(apply);
      paint();
    }
  });

  chrome.storage.local.get(['speed', 'off', 'sleep', 'back']).then((s) => {
    back = s.back ?? 1;
    armSleep(s.sleep);
    if (window === top) prune();
    speed = s.speed ?? null;
    off = s.off || {};
    ready = true;
    syncKeepPlaying();
    list().forEach(apply);
  });

  watch(document);
  for (const type of ['DOMContentLoaded', 'load']) addEventListener(type, () => scan(document));
})();
