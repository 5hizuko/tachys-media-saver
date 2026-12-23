# Tachy's X/Twitter Media Saver

Chrome extension that downloads images, GIFs and videos.

## To use, right-click the media you want to download

<img src="docs/right-click.png" alt="Right-clicking a GIF on X, with Save GIF in the menu" width="586">

<img src="docs/save.png" alt="The Save As window, with a GIF ready message on the page" width="800">

- GIFs save as real `.gif` files. X stores them as MP4s, so they are converted back on your computer.
- Profile photos and banners work too.

## Settings

Click the extension's icon in the toolbar to change GIF frame rate, quality and size limit, video quality, and where files are saved.

<img src="docs/popup.png" alt="The settings popup in light and dark mode" width="720">

## Install

1. Download or clone this repo to a permanent folder. Chrome runs the extension from there.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder that contains `manifest.json`.
4. Refresh any X tabs that were already open.

After changing or updating the files, click the reload arrow on the extension's card in `chrome://extensions`, then refresh X.
