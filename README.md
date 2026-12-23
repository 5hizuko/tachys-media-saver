# X Media Saver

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

Click the toolbar icon to save GIFs as MP4, cap video quality, choose a subfolder of Downloads, or be asked where to save each time.

## How it works

| File | Job |
| --- | --- |
| `page.js` | Runs in X's page and notes the media links in the data X already loads |
| `content.js` | Finds the media under the pointer, updates the menu item, and keeps X's own right-click menu from replacing Chrome's |
| `background.js` | Owns the menu item and does the downloads |
| `offscreen.html`, `offscreen.js` | Hidden page that runs GIF conversions |
| `gif.js`, `mp4.js` | Read X's MP4 clip and write a `.gif` |
| `shared.js` | Settings and video quality choice |
| `popup.*` | Settings popup |

## Limits

- Live streams and their replays can't be saved.
- Long or large GIFs can take a while to convert.
- A redesign of X's site may break it.

## Privacy

Nothing you view or save is sent anywhere. The extension only talks to X.

## Credits

GIF encoding by [gifenc](https://github.com/mattdesl/gifenc) (MIT, see `lib/gifenc-LICENSE.md`).
