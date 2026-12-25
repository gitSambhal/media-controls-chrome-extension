// The shortcut mutes the whole tab. It works on every page, also with no player on it.
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'mute-tab') return;
  tab ??= (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (tab) chrome.tabs.update(tab.id, { muted: !tab.mutedInfo?.muted });
});
