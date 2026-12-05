# Now Playing Mini

A small always-on-top window showing what the **Spotify desktop app on this PC** is playing, with Previous / Play-Pause / Next.
Click the chevron (or double-click the background) to switch between the mini bar and the big view.

| Mini bar | Expanded |
|---|---|
| ![The mini bar: cover, song title, artist, progress bar and playback controls](docs/screenshots/mini-player.png) | ![The expanded view: large cover, song details, progress and volume sliders, and big playback controls](docs/screenshots/expanded.png) |

<sub>Screenshots show a made-up song and cover.</sub>

See [CHANGELOG.md](CHANGELOG.md) for the bugs fixed along the way and how.

It reads Spotify through Windows' own media controls (the same thing behind the media pop-up you see when you press a
media key). No Spotify login, developer account or Premium needed. Windows 10/11 only.

Limits: it only sees Spotify playing on this PC (not your phone or other devices), and Free accounts still have
Spotify's normal skip limits.

## What's in this folder

| | |
|---|---|
| `Now Playing Mini.exe` | The app. Double-click to run. |
| `src/` | The app's code: window (`main.js`), player UI (`index.html`, `style.css`, `renderer.js`), search panel (`search.*`), Spotify helper (`media.ps1`), tray icon. |
| `scripts/` | Tools: `test.js` (self-check, `npm test`) and `make-icon.ps1` (redraws `src/icon.png`). |
| `package.json` | Project settings and the `npm` commands. |
| `node_modules/` | Downloaded by `npm install`; never edit it. |

## 1. Install Node.js

1. Go to https://nodejs.org and download the **LTS** version (or run `winget install OpenJS.NodeJS.LTS`).
2. Run the installer and keep the default options.
3. Open a **new** PowerShell window and check it worked:
   ```
   node --version
   npm --version
   ```

## 2. Run it

Open the Spotify desktop app and play something. Then in PowerShell, inside this folder:

```
npm install
npm start
```

- **Drag** the window by its background.
- **×** hides the window. Bring it back with the tray icon (green dot in the system tray; it may be under the `^` arrow).
- **Volume** (Spotify's own level in the Windows Volume Mixer): hover the speaker icon, or scroll over the player.
  Click the speaker to mute/unmute. It's greyed out until Spotify has played something since it started.
- Tray menu:
  - **Show/Hide**
  - **Always on top**: keeps it above other windows, including games in borderless mode.
  - **Game mode (never take focus)**: clicking the player no longer takes focus away from your game. It's remembered.
  - **Click-through**: the player dims and clicks go to whatever is underneath. Turn it off again from the tray.
  - **Transparent mode**: only the controls show, on a very faint white tint. It's remembered.
  - **Background opacity**: how visible that tint is: Barely visible (0.03), Faint (0.06) or Light (0.12). For any other
    value from 0 to 0.3, set `"backgroundOpacity"` in `%APPDATA%\now-playing-mini\config.json` and restart the player.
  - **Quit**

### Over games

The player can only appear over games running in **borderless** mode. In **exclusive fullscreen** a game takes over
the whole screen, and no normal app can draw on top of it. The player will be hidden, but your keyboard's media keys still control Spotify.

To see it in-game, open the game's video/display settings and set display mode to **Borderless**, **Borderless windowed**
or **Fullscreen windowed** (the name varies by game).

Windows 10/11 **Fullscreen optimizations** also affects this. It's on by default and quietly runs many "fullscreen"
games as borderless, which lets the player show. If it was turned off for a game (right-click the game's .exe →
Properties → Compatibility → "Disable fullscreen optimizations"), untick that box.
- Position and collapsed/expanded state are remembered.

Optional self-check: `npm test` (prints what's playing and `media helper OK`).

## 3. Make a real app you can double-click

```
npm run dist
```

This creates **`Now Playing Mini.exe`** right in this folder. Double-click it to start the player; no install needed.
You can move or copy it anywhere (Desktop, or right-click → **Pin to Start / Pin to taskbar**).
Run `npm run dist` again after changing the code to rebuild it.

It takes a few seconds to open, because the single .exe unpacks itself each time it starts.
The app isn't code-signed, so SmartScreen may say "Windows protected your PC": click **More info → Run anyway**.

## Troubleshooting

| Problem | Fix |
|---|---|
| "Spotify isn't open" | Open the Spotify **desktop** app (the web player in a browser doesn't count). |
| "Nothing playing" while music plays | Pause and play once in Spotify so it re-announces the song to Windows. If it persists, restart Spotify. |
| No progress bar | Spotify didn't report the song length (happens with some content). Title and controls still work. |
| "Spotify ignored that button" | Spotify refused the command, e.g. a Free account out of skips, or an ad is playing. |
| "Windows media error" / "Media helper stopped" | It restarts itself on the next update. If it keeps happening, run `npm test` and check the error it prints. |
| "Electron failed to install correctly" | Delete the `node_modules` folder and run `npm install` again. If npm warns about "install scripts not yet covered by allowScripts", run `npm install-scripts approve electron electron-winstaller` first. |
| `npm` is not recognized | Node.js isn't installed, or open a new PowerShell window after installing it. |
| Window is off-screen | Delete `window-state.json` from `%APPDATA%\now-playing-mini` (or `%APPDATA%\Now Playing Mini` for the installed app). |
