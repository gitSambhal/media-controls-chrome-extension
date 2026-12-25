# Suhail Akhtar's Media Controls

![Suhail Akhtar's Media Controls](docs/shots/banner.png)

Chrome extension that adds speed and playback controls to video and audio on any site.

[Launch page](https://gitsambhal.github.io/media-controls-chrome-extension/) and [test page](https://gitsambhal.github.io/media-controls-chrome-extension/test.html).

## License

[MIT](LICENSE)

## Credits

The demo and test pages stream [Big Buck Bunny](https://peach.blender.org/) © Blender Foundation, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), from archive.org.

## Install

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this folder.
4. Reload the tabs that were already open.

To update, replace the files in the folder and click the reload button for the extension at `chrome://extensions`.

## Use

- Move the pointer over a video to show a speed badge. It goes away when the pointer leaves the video. Click the badge to open or close the side buttons and the timeline.
- Press `R` or click `1×` to go back to 1x. On YouTube, the timeline sits above YouTube's own bar.
- Click `⋯` for frame step, zoom (up to 3x), rotate, flip, loop and the sleep timer. These take the place of the timeline and the other side buttons until you click `⋯` again. Play stays.
- The sleep timer pauses all players after 15, 30 or 60 minutes. It is also in the toolbar popup.
- A video of 5 minutes or more continues where you stopped. The extension keeps up to 200 positions in the browser, without page addresses. It does not keep them in incognito windows.
- Click the toolbar icon to control audio and the videos that are on screen or in play, or to turn the extension off for a site.
- Keys: `S` slower, `D` faster, `R` reset to 1x, `Z` / `X` skip 10 seconds.
- `Alt+Shift+M` mutes or unmutes the whole tab. The popup has the same button. Change the shortcut at `chrome://extensions/shortcuts`.
- `G` switches between 2x and your usual speed.
- `V` switches between 16x and your usual speed, to get past an ad. The usual speed also returns when that video ends or the player loads the next one.
- Speed goes from 0.25x to 16x, in steps of 0.25 up to 4x and steps of 1 above.

The speed you choose applies to all sites until you change it.

On Instagram, videos keep playing when you switch to another tab or window. On WhatsApp Web, large videos such as status videos do the same. While one plays, WhatsApp believes that you are still looking, so it can mark new messages in the open chat as read.

While audio plays, such as a voice message, a speed badge shows at the bottom right. Click it for speed controls.

## Limits

- Audio made with the Web Audio API (no media element) cannot be controlled.
- The fullscreen button of this extension shows the browser's own controls. The overlay still shows in most site fullscreen modes.
