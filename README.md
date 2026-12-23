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

## Privacy

Nothing you view or save is sent anywhere. The extension only talks to X.

## Copyright

- Photos, GIFs and videos belong to the people who made them. Ask before reposting.
- Agnes Tachyon is from *Umamusume: Pretty Derby*, by Cygames. The icon art was commissioned for this extension.
- The font is [M PLUS Rounded 1c](https://fonts.google.com/specimen/M+PLUS+Rounded+1c), used under the SIL Open Font License (see `fonts/LICENSE.txt`).
- Version 1.0.0 made GIFs with [gifenc](https://github.com/mattdesl/gifenc) by Matt DesLauriers (MIT License). Later versions use their own converter.
- This is a fan project, not affiliated with X or Cygames.
