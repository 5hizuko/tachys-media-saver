<img src="icons/logo.png" alt="Laughing Tachyon, the extension's logo" width="160" align="right">

# Tachy's X/Twitter Media Saver

A Chrome extension that adds one **Save** item to the right-click menu for photos, GIFs and videos on X.

- **Photos** save at original size, as the JPG or PNG that was uploaded.
- **Videos** save at the best quality X offers, up to 4K. The menu shows which.
- **GIFs** save as real `.gif` files. X stores them as MP4s, so they are converted back on your computer.
- Profile photos and banners work too.

Files are named `account-postID-number`, such as `NASA-123456-1.jpg`.

## Install

1. Download or clone this repo to a permanent folder. Chrome runs the extension from there.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder that contains `manifest.json`.
4. Refresh any X tabs that were already open.

After changing or updating the files, click the reload arrow on the extension's card in `chrome://extensions`, then refresh X.

## Settings

<img src="docs/popup.png" alt="The settings popup in light and dark mode" width="560">

Click the toolbar icon. It changes face to match what you're pointing at, and so do the messages shown while saving.

| Setting | Options |
| --- | --- |
| GIF: save as | GIF, or MP4 to keep X's own file |
| GIF: frame rate | Same as original, 30, 24, 20, 15 or 10 fps. Frames are never added. |
| GIF: quality | High, medium or low. Lower means fewer colours and smaller files. |
| GIF: size limit | None, 20, 15, 10 or 5 MB |
| Video quality | Best available, up to 1080p or up to 720p |
| Subfolder | A folder inside Downloads |
| Ask where to save | Shows Save As every time |

**Report an issue** at the bottom opens a new issue in this repo.

With a size limit, a GIF that's too big has its colours simplified first, then its picture made smaller. If the frame rate is set to the original, some frames may go too. A message shows the final size.

## How it works

| File | Job |
| --- | --- |
| `page.js` | Runs in X's page and notes the media links in the data X already loads |
| `content.js` | Finds the media under the pointer, updates the menu item, and keeps X's own right-click menu from replacing Chrome's |
| `background.js` | Owns the menu item and does the downloads |
| `offscreen.html`, `offscreen.js` | Hidden page that runs GIF conversions |
| `mp4.js` | Reads X's MP4 clip |
| `gif.js` | Plans the conversion: timing, size limit, and sharing the work between CPU cores |
| `gif-worker.js`, `gif-frame.js` | Turn each picture into a GIF frame |
| `shared.js` | Settings and video quality choice |
| `popup.*` | Settings popup |

## Limits

- Live streams and their replays can't be saved.
- Long or large GIFs take a few seconds to convert.
- The right-click menu always shows the main icon. Chrome doesn't allow one per menu item.
- A redesign of X's site may break it.

## Privacy

Nothing you view or save is sent anywhere. The extension only talks to X.

## Credits

The icon art was commissioned for this extension. The character is Agnes Tachyon from *Umamusume: Pretty Derby*, by Cygames.

The popup uses [M PLUS Rounded 1c](https://fonts.google.com/specimen/M+PLUS+Rounded+1c) under the SIL Open Font License, see `fonts/LICENSE.txt`.
