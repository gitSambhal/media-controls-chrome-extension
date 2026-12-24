// A copy of the extension's controls, so visitors can try them without an install.
// It steps aside when the real extension is on, because that draws its own.
(() => {
  const video = document.getElementById('demo');
  const ui = document.querySelector('.ui');
  const ICONS = {
    play: 'M7 5l12 7-12 7z', pause: 'M8 5v14M16 5v14',
    back: 'M11 6l-7 6 7 6M20 6l-7 6 7 6', fwd: 'M13 6l7 6-7 6M4 6l7 6-7 6',
    sound: 'M4 9v6h4l5 4V5L8 9zM17 8a6 6 0 010 8', mute: 'M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6',
    pip: 'M3 5h18v14H3zM12 12h6v4h-6z', full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
    more: 'M5 12h.01M12 12h.01M19 12h.01', prev: 'M16 6l-6 6 6 6M6 5v14', next: 'M8 6l6 6-6 6M18 5v14',
    zoomOut: 'M10 4a6 6 0 100 12 6 6 0 100-12M15 15l5 5M7 10h6', zoomIn: 'M10 4a6 6 0 100 12 6 6 0 100-12M15 15l5 5M7 10h6M10 7v6',
    rotate: 'M19 12a7 7 0 11-2-5M18 3v5h-5', flip: 'M12 3v18M8 7l-5 5 5 5zM16 7l5 5-5 5z',
    loop: 'M4 12a6 6 0 016-6h9M16 3l3 3-3 3M20 12a6 6 0 01-6 6H5M8 21l-3-3 3-3',
  };
  const view = { zoom: 1, turn: 0, flip: false };
  const setSpeed = (v) => (video.playbackRate = Math.min(16, Math.max(0.25, v)));
  const seekBy = (s) => (video.currentTime = Math.min(video.duration || 0, Math.max(0, video.currentTime + s)));
  const step = (direction) => { video.pause(); seekBy(direction / 30); };
  function draw() {
    const side = view.turn % 180 !== 0;
    const size = view.zoom * (side ? video.clientHeight / video.clientWidth : 1);
    const x = view.flip && !side ? -size : size, y = view.flip && side ? -size : size;
    video.style.scale = `${x} ${y}`;
    video.style.rotate = `${view.turn}deg`;
  }
  const actions = {
    faster: () => setSpeed(video.playbackRate + (video.playbackRate >= 4 ? 1 : 0.25)),
    slower: () => setSpeed(video.playbackRate - (video.playbackRate > 4 ? 1 : 0.25)),
    play: () => (video.paused ? video.play().catch(() => {}) : video.pause()),
    back: () => seekBy(-10),
    fwd: () => seekBy(10),
    mute: () => (video.muted = !video.muted),
    pip: () => (document.pictureInPictureElement ? document.exitPictureInPicture() : video.requestPictureInPicture?.()?.catch(() => {})),
    full: () => (document.fullscreenElement ? document.exitFullscreen() : ui.parentNode.requestFullscreen?.()),
    more: () => ui.classList.toggle('more'),
    prev: () => step(-1),
    next: () => step(1),
    zoomOut: () => { view.zoom = Math.max(1, view.zoom - 0.25); draw(); },
    zoomIn: () => { view.zoom = Math.min(3, view.zoom + 0.25); draw(); },
    rotate: () => { view.turn = (view.turn + 90) % 360; draw(); },
    flip: () => { view.flip = !view.flip; draw(); },
    loop: () => (video.loop = !video.loop),
  };
  const svg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
  const button = (action, label, content = svg(action)) => `<button type="button" data-a="${action}" aria-label="${label}" title="${label}">${content}</button>`;
  ui.innerHTML = `
    <div class="rail glass">
      <button type="button" class="badge" aria-label="Show or hide controls">1×</button>
      ${button('faster', 'Faster', '+')}${button('slower', 'Slower', '−')}${button('play', 'Play or pause')}
      ${button('back', 'Back 10 seconds')}${button('fwd', 'Forward 10 seconds')}${button('mute', 'Mute', svg('sound'))}
      ${button('pip', 'Picture-in-picture')}${button('full', 'Fullscreen')}${button('more', 'More tools')}
    </div>
    <div class="dock glass">
      <input type="range" min="0" max="1000" value="0" aria-label="Seek">
      <span class="time"></span>
      ${[1, 1.5, 2].map((v) => `<button type="button" class="preset" data-s="${v}">${v}×</button>`).join('')}
      <span class="extra">
        ${button('prev', 'Previous frame')}${button('next', 'Next frame')}${button('zoomOut', 'Zoom out')}${button('zoomIn', 'Zoom in')}
        ${button('rotate', 'Rotate')}${button('flip', 'Flip')}${button('loop', 'Loop')}
      </span>
    </div>`;

  const badge = ui.querySelector('.badge');
  const seek = ui.querySelector('input');
  const time = ui.querySelector('.time');
  const icon = (action, name) => {
    const b = ui.querySelector(`[data-a="${action}"]`);
    if (b.dataset.icon !== name) { b.dataset.icon = name; b.innerHTML = svg(name); }
  };
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  // Slow speech is wide, fast speech is narrow.
  const widths = [[0.25, 125], [0.5, 125], [1, 108], [1.5, 92], [2, 78], [3, 62], [16, 62]];
  function paint() {
    const rate = video.playbackRate;
    const [, width] = widths.reduce((a, b) => (Math.abs(b[0] - rate) < Math.abs(a[0] - rate) ? b : a));
    document.documentElement.style.setProperty('--wdth', width);
    badge.textContent = `${rate}×`;
    document.querySelector('.hero .pill .rate').textContent = `${rate}×`;
    ui.querySelectorAll('.preset').forEach((b) => b.classList.toggle('on', Number(b.dataset.s) === rate));
    ui.querySelector('[data-a="loop"]').classList.toggle('on', video.loop);
    icon('play', video.paused ? 'play' : 'pause');
    icon('mute', video.muted ? 'mute' : 'sound');
    seek.value = video.duration ? (video.currentTime / video.duration) * 1000 : 0;
    time.textContent = `${clock(video.currentTime)} / ${clock(video.duration || 0)}`;
  }
  ui.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b === badge) ui.classList.toggle('open');
    else if (b.dataset.s) setSpeed(Number(b.dataset.s));
    else actions[b.dataset.a]();
    paint();
  });
  seek.addEventListener('input', () => (video.currentTime = (seek.value / 1000) * video.duration || 0));
  for (const type of ['ratechange', 'play', 'pause', 'timeupdate', 'volumechange', 'loadedmetadata']) video.addEventListener(type, paint);

  const detect = () => {
    const installed = document.documentElement.hasAttribute('data-mcx-keep');
    ui.hidden = installed;
    if (installed) {
      video.style.scale = video.style.rotate = '';
      document.getElementById('hint').textContent = 'You have the extension. Point at the video to use it.';
    }
  };
  new MutationObserver(detect).observe(document.documentElement, { attributes: true, attributeFilter: ['data-mcx-keep'] });
  if (video.clientHeight >= 300) ui.classList.add('open');
  detect();
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) video.play().catch(() => {});
  paint();
})();
