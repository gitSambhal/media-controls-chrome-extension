// Runs in the page's own JS world. It only tells content.js where to look.
(() => {
  const announce = (node) =>
    node.dispatchEvent(new CustomEvent('mcx-found', { bubbles: true, composed: true }));

  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    // `new Audio()` players never enter the DOM, so content.js cannot see them.
    // A hidden <audio> in the document plays the same way.
    if (!this.isConnected && this instanceof HTMLAudioElement && !this.controls) {
      document.documentElement?.append(this);
    }
    if (this.isConnected) announce(this);
    return play.apply(this, args);
  };

  const attachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (...args) {
    const root = attachShadow.apply(this, args);
    setTimeout(() => this.isConnected && announce(this));
    return root;
  };

  // Instagram and WhatsApp pause videos when you leave the tab or window. Hide that from them.
  const whatsapp = location.hostname === 'web.whatsapp.com';
  if (!whatsapp && !/(^|\.)instagram\.com$/.test(location.hostname)) return;
  // WhatsApp also uses focus to mark messages as read and to hold back notifications.
  // So there, hide it only while a large video plays, such as a status.
  const bigVideoPlaying = () =>
    [...document.querySelectorAll('video')].some((v) => !v.paused && v.clientHeight > innerHeight * 0.4);
  // content.js sets this attribute while the extension is on for the site.
  const keep = () => document.documentElement.hasAttribute('data-mcx-keep') && (!whatsapp || bigVideoPlaying());
  const real = {};
  const fake = (name, value) => {
    const { get } = Object.getOwnPropertyDescriptor(Document.prototype, name);
    real[name] = () => get.call(document);
    Object.defineProperty(Document.prototype, name, {
      configurable: true,
      get() { return keep() ? value : get.call(this); },
    });
  };
  fake('hidden', false);
  fake('visibilityState', 'visible');
  const hasFocus = Document.prototype.hasFocus;
  Document.prototype.hasFocus = function () { return keep() || hasFocus.call(this); };

  // WhatsApp must still learn that you left, once the video is over.
  let timer = 0;
  let quiet = 0;
  const tellLater = () => {
    timer ||= setInterval(() => {
      quiet = keep() ? 0 : quiet + 1;
      if (quiet < 2) return; // allow the gap between two status videos
      clearInterval(timer);
      timer = quiet = 0;
      if (!hasFocus.call(document)) dispatchEvent(new Event('blur'));
      if (real.hidden()) document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    }, 1000);
  };

  for (const type of ['visibilitychange', 'webkitvisibilitychange', 'blur']) {
    addEventListener(type, (e) => {
      // A text field that loses focus also fires blur. Let that one through.
      if (!keep() || (type === 'blur' && e.target !== window)) return;
      e.stopImmediatePropagation();
      if (whatsapp) tellLater();
    }, true);
  }

  const pause = HTMLMediaElement.prototype.pause;
  HTMLMediaElement.prototype.pause = function () {
    if (keep() && real.hidden() && this instanceof HTMLVideoElement) return;
    return pause.call(this);
  };
})();
