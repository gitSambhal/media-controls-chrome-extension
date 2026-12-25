const $ = (id) => document.getElementById(id);
const rows = new Map(); // "frameId:id" -> { el, seen }
let tabId = null;
let host = null;
let speed = 1;

const send = (frameId, name, id, value) =>
  chrome.tabs.sendMessage(tabId, { type: 'command', name, id, value }, { frameId }).catch(() => {});

function setSpeed(v) {
  speed = Math.min(16, Math.max(0.25, v));
  $('rate').textContent = `${speed}x`;
  chrome.storage.local.set({ speed });
}

function createRow(frameId, item) {
  const el = document.createElement('div');
  el.className = 'item';
  const name = document.createElement('div');
  name.className = 'name';
  const row = document.createElement('div');
  row.className = 'row';
  const button = (cls, label, command) => {
    const b = document.createElement('button');
    b.className = cls;
    b.textContent = label;
    b.onclick = () => send(frameId, command, item.id);
    row.append(b);
  };
  const range = (cls, command) => {
    const i = document.createElement('input');
    i.type = 'range';
    i.className = cls;
    i.max = 1;
    i.step = 'any';
    i.setAttribute('aria-label', cls);
    i.oninput = () => send(frameId, command, item.id, Number(i.value));
    row.append(i);
  };
  button('play', '▶', 'toggle');
  button('back', '«10', 'back');
  button('fwd', '10»', 'fwd');
  button('mute', '🔊', 'mute');
  range('vol', 'volume');
  const seekRow = document.createElement('div');
  seekRow.className = 'row';
  const seek = document.createElement('input');
  seek.type = 'range';
  seek.className = 'seek';
  seek.max = 1;
  seek.step = 'any';
  seek.setAttribute('aria-label', 'seek');
  seek.oninput = () => send(frameId, 'seek', item.id, Number(seek.value));
  const time = document.createElement('span');
  time.className = 'time';
  seekRow.append(seek, time);
  el.append(name, row, seekRow);
  $('items').append(el);
  return { el };
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type !== 'media' || sender.tab?.id !== tabId) return;
  if (sender.frameId === 0) showSite(msg.host);
  for (const item of msg.items) {
    const key = `${sender.frameId}:${item.id}`;
    if (!rows.has(key)) rows.set(key, createRow(sender.frameId, item));
    const row = rows.get(key);
    row.seen = Date.now();
    const q = (s) => row.el.querySelector(s);
    q('.name').textContent = `${item.kind === 'video' ? '🎬' : '🎵'} ${item.title}`;
    q('.play').textContent = item.paused ? '▶' : '❚❚';
    q('.mute').textContent = item.muted ? '🔇' : '🔊';
    q('.time').textContent = `${item.time} / ${item.length}`;
    if (document.activeElement !== q('.vol')) q('.vol').value = item.muted ? 0 : item.volume;
    if (document.activeElement !== q('.seek')) q('.seek').value = item.at;
  }
});

async function showSite(name) {
  host = name;
  const { off = {} } = await chrome.storage.local.get('off');
  $('host').textContent = `On for ${host || 'local files'}`;
  $('on').checked = !off[host];
}

$('on').onchange = async () => {
  if (host === null) return;
  const { off = {} } = await chrome.storage.local.get('off');
  if ($('on').checked) delete off[host];
  else off[host] = true;
  chrome.storage.local.set({ off });
};

$('slower').onclick = () => setSpeed(speed - (speed > 4 ? 1 : 0.25));
$('faster').onclick = () => setSpeed(speed + (speed >= 4 ? 1 : 0.25));
document.querySelectorAll('[data-speed]').forEach((b) => (b.onclick = () => setSpeed(Number(b.dataset.speed))));

// Off, 15, 30, 60 minutes. Every tab reads the same timer.
let sleep = { at: 0, min: 0 };
const sleepLeft = () => Math.max(0, Math.ceil((sleep.at - Date.now()) / 60000));
const paintSleep = () => ($('sleep').textContent = `Sleep timer: ${sleepLeft() ? `${sleepLeft()} min left` : 'off'}`);
$('sleep').onclick = () => {
  const min = { 0: 15, 15: 30, 30: 60, 60: 0 }[sleepLeft() ? sleep.min : 0];
  sleep = { at: min ? Date.now() + min * 60000 : 0, min };
  chrome.storage.local.set({ sleep });
  paintSleep();
};

// Mutes the whole tab, including sound that has no player on the page.
async function paintMute() {
  const muted = !!(await chrome.tabs.get(tabId)).mutedInfo?.muted;
  $('muteTab').textContent = muted ? '🔇 Unmute this tab' : '🔊 Mute this tab';
  $('muteTab').setAttribute('aria-pressed', String(muted));
}
$('muteTab').onclick = async () => {
  const { mutedInfo } = await chrome.tabs.get(tabId);
  await chrome.tabs.update(tabId, { muted: !mutedInfo?.muted });
  paintMute();
};

let parts = [];
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type !== 'report-part' || sender.tab?.id !== tabId) return;
  parts.push(`frame ${sender.frameId} ${msg.frame}`, ...msg.lines);
});
$('report').onclick = () => {
  parts = [`Media Controls ${chrome.runtime.getManifest().version}`];
  chrome.tabs.sendMessage(tabId, { type: 'report' }).catch(() => {});
  setTimeout(async () => {
    const text = parts.join('\n');
    $('reportText').value = text;
    $('reportText').hidden = false;
    await navigator.clipboard.writeText(text).then(
      () => ($('report').textContent = 'Copied'),
      () => $('reportText').select(),
    );
  }, 600);
};

function poll() {
  chrome.tabs.sendMessage(tabId, { type: 'list' }).catch(() => {});
  for (const [key, row] of rows) {
    if (Date.now() - row.seen > 2500) {
      row.el.remove();
      rows.delete(key);
    }
  }
  $('empty').hidden = rows.size > 0;
  paintSleep();
  paintMute(); // the shortcut or the tab strip can change it
}

(async () => {
  // ?tab=<id> lets a test open this page in a normal tab.
  const forced = Number(new URLSearchParams(location.search).get('tab'));
  tabId = forced || (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id;
  speed = (await chrome.storage.local.get('speed')).speed ?? 1;
  $('rate').textContent = `${speed}x`;
  sleep = (await chrome.storage.local.get('sleep')).sleep || sleep;
  poll();
  setInterval(poll, 700);
})();
