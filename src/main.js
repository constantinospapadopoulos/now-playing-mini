// Main process: owns the window, the tray, and the media helper (media.ps1) that talks to Spotify through
// Windows' media controls. No Spotify account, API or login involved; it sees Spotify playing on this PC only.

const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, screen, dialog, desktopCapturer, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const SIZE = { collapsed: { width: 360, height: 90 }, expanded: { width: 360, height: 520 } };
const STATE_FILE = () => path.join(app.getPath('userData'), 'window-state.json');

let win, tray;
let expanded = false;
let theme = 'album'; // 'album' = colours from the cover, 'desktop' = colours from what's on screen
let onTop = true;     // tray: "Always on top"
let gameMode = false; // tray: "Game mode" - the player never takes keyboard focus (saved between launches)
let clickThrough = false; // tray: "Click-through" - clicks pass to whatever is underneath (not saved, so you can't get stuck)
let transparentMode = false; // tray: "Transparent mode" - only the controls show, on a faint white tint (saved)
let bgOpacity = 0.06;        // how strong that tint is; lives in config.json so it can be hand-edited

// 'screen-saver' is the highest always-on-top level Electron has; it sits above borderless fullscreen games.
const TOP_LEVEL = 'screen-saver';

// ---------- window state (position + collapsed/expanded) ----------

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

function saveState() {
  if (!win) return;
  const { x, y } = win.getBounds();
  fs.writeFileSync(STATE_FILE(), JSON.stringify({ x, y, expanded, theme, gameMode, transparentMode }));
}

// ---------- transparent mode ----------
// The window is always created transparent (Electron can't switch that later); the mode itself is just a CSS class.

const CONFIG_FILE = () => path.join(app.getPath('userData'), 'config.json');
const OPACITY_PRESETS = [['Barely visible', 0.03], ['Faint', 0.06], ['Light', 0.12]];

// config.json is edited by hand, so only accept a number from 0 to 0.3.
const validOpacity = (v) => (typeof v === 'number' && v >= 0 && v <= 0.3 ? v : 0.06);

function sendLook() {
  if (win) win.webContents.send('win:look', { transparent: transparentMode, opacity: bgOpacity });
}

function setTransparentMode(on) {
  transparentMode = on;
  hoverTracking(on);
  sendLook();
  saveState();
}

function setOpacity(v) {
  bgOpacity = v;
  fs.writeFileSync(CONFIG_FILE(), JSON.stringify({ ...readJson(CONFIG_FILE()), backgroundOpacity: v }, null, 2));
  sendLook();
  createTray(); // rebuild the menu so the ticked preset matches
}

// Windows sends no mouse moves to the page over the draggable background, so CSS :hover can't see the cursor there.
// While transparent mode is on, check the cursor 10 times a second and tell the page when it enters or leaves.
let hoverTimer, hovering = false;
function hoverTracking(on) {
  clearInterval(hoverTimer);
  if (!on) return;
  hoverTimer = setInterval(() => {
    if (win.isDestroyed()) return;
    const c = screen.getCursorScreenPoint(), b = win.getBounds();
    const inside = c.x >= b.x && c.x < b.x + b.width && c.y >= b.y && c.y < b.y + b.height;
    if (inside !== hovering) win.webContents.send('win:hover', (hovering = inside));
  }, 100);
}

// ---------- staying on top of games ----------

// Windows can quietly drop a window's "topmost" spot (a game going fullscreen, alt-tab, a display change), so put it back.
// Neither call is meant to activate the player; in testing the foreground game kept keyboard focus through the timer.
function raise() {
  if (!onTop || !win || win.isDestroyed() || !win.isVisible()) return;
  win.setAlwaysOnTop(true, TOP_LEVEL);
  win.moveTop();
}

// Show without activating: a normal show() would take focus from a game, which can minimize it or freeze its input.
function showPlayer() {
  win.showInactive();
  raise();
}

const togglePlayer = () => (win.isVisible() ? win.hide() : showPlayer());

function setOnTop(on) {
  onTop = on;
  win.setAlwaysOnTop(on, TOP_LEVEL);
  if (searchWin) searchWin.setAlwaysOnTop(on, TOP_LEVEL);
  raise();
}

// Game mode: the window can't take focus, but its buttons still get clicks. Typing into the player (volume arrow keys)
// stops working in this mode; the search panel is a separate window and still takes focus so you can type.
function setGameMode(on) {
  gameMode = on;
  win.setFocusable(!on);
  saveState();
}

function setClickThrough(on) {
  clickThrough = on;
  win.setIgnoreMouseEvents(on, { forward: true }); // forward: hover effects still work, clicks go to the game; turn off from the tray
  win.setOpacity(on ? 0.6 : 1);                    // dimmed = "you can't click me right now"
}

// ---------- theme ----------

let desktopTimer;
function setTheme(next) {
  theme = next;
  clearInterval(desktopTimer);
  if (theme === 'desktop') { sampleDesktop(); desktopTimer = setInterval(sampleDesktop, 3000); }
  win.webContents.send('theme', theme);
  saveState();
}

// Send the renderer a tiny (48x27) snapshot of the screen the player is on; it only reads the colours.
async function sampleDesktop() {
  if (!win.isVisible()) return;
  try {
    const display = screen.getDisplayMatching(win.getBounds());
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 48, height: 27 } });
    const source = sources.find((s) => s.display_id === String(display.id)) || sources[0];
    if (source && theme === 'desktop') win.webContents.send('desktop-frame', source.thumbnail.toDataURL());
  } catch {} // a missed sample just keeps the previous colours
}

function showSettings() {
  Menu.buildFromTemplate([
    { label: 'Album colors', type: 'radio', checked: theme === 'album', click: () => setTheme('album') },
    { label: 'Dynamic desktop', type: 'radio', checked: theme === 'desktop', click: () => setTheme('desktop') },
  ]).popup({ window: win });
}

// Drop a saved position that is no longer on any screen (e.g. a monitor was unplugged).
function onScreen(x, y) {
  return screen.getAllDisplays().some(({ workArea: a }) =>
    x >= a.x && y >= a.y && x < a.x + a.width && y < a.y + a.height);
}

// ---------- media helper (one long-running PowerShell process) ----------

let helper = null;
let pending = []; // replies come back in the same order commands were sent

function startHelper() {
  // In the packaged app the script is unpacked next to app.asar so PowerShell can read it (see "asarUnpack").
  const script = path.join(__dirname, 'media.ps1').replace('app.asar', 'app.asar.unpacked');
  helper = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true });
  let buffer = '';
  helper.stdout.setEncoding('utf8');
  helper.stdout.on('data', (chunk) => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 1);
      let reply;
      try { reply = JSON.parse(line); } catch { reply = { error: 'Bad reply from media helper' }; }
      const resolve = pending.shift();
      if (resolve) resolve(reply);
    }
  });
  helper.on('error', () => {}); // handled by 'exit'
  helper.on('exit', () => {
    helper = null;
    pending.splice(0).forEach((resolve) => resolve({ error: 'Media helper stopped, restarting…' }));
  });
}

function ask(command) {
  if (pending.length > 3 && helper) helper.kill(); // stuck: restart it on the next call
  if (!helper) startHelper();
  return new Promise((resolve) => {
    pending.push(resolve);
    helper.stdin.write(command + '\n');
  });
}

// ---------- window ----------

// Resizing a transparent window frame by frame is choppy, so the card animates in CSS instead and the window
// is resized once, while the extra area is invisible: before growing, or after the card has shrunk.
let resizeTimer;
function toggleExpanded() {
  expanded = !expanded;
  clearTimeout(resizeTimer);
  const resize = () => {
    const { x, y, width } = win.getBounds(); // keep x/y so the top-left corner stays put
    win.setBounds({ x, y, width, height: SIZE[expanded ? 'expanded' : 'collapsed'].height });
  };
  if (expanded) resize(); else resizeTimer = setTimeout(resize, 300); // 300 ms > the CSS transition
  win.webContents.send('win:expanded', expanded);
  saveState();
}

function createWindow() {
  const saved = readJson(STATE_FILE());
  expanded = !!saved.expanded;
  theme = saved.theme === 'desktop' ? 'desktop' : 'album';
  gameMode = saved.gameMode === true;
  transparentMode = saved.transparentMode === true;
  if (!fs.existsSync(CONFIG_FILE())) fs.writeFileSync(CONFIG_FILE(), JSON.stringify({ backgroundOpacity: 0.06 }, null, 2));
  bgOpacity = validOpacity(readJson(CONFIG_FILE()).backgroundOpacity);
  const pos = onScreen(saved.x, saved.y) ? { x: saved.x, y: saved.y } : {};

  win = new BrowserWindow({
    ...SIZE[expanded ? 'expanded' : 'collapsed'],
    ...pos,
    show: false, // shown with showInactive() below, so starting it never steals focus
    focusable: !gameMode,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000', // fully see-through; the page draws everything visible
    hasShadow: false,             // the OS shadow is what shows as an outline around a transparent window
    resizable: false,
    maximizable: false,
    alwaysOnTop: true,
    skipTaskbar: true, // lives in the tray instead
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setAlwaysOnTop(true, TOP_LEVEL);
  win.loadFile(path.join(__dirname, 'index.html'));
  win.once('ready-to-show', showPlayer);
  // Moments when Windows may have pushed it down: re-assert on top (does nothing if "Always on top" is off).
  win.on('blur', raise);
  win.on('show', raise);
  win.on('restore', raise);
  win.webContents.on('did-finish-load', () => {
    win.webContents.send('win:expanded', expanded);
    setTheme(theme);
    sendLook();
  });
  hoverTracking(transparentMode);
  win.on('moved', saveState);
  win.on('move', () => placeSearch());   // the panel follows the player while it's dragged
  win.on('resize', () => placeSearch()); // ...and when it expands/collapses

  // Windows doesn't deliver double-clicks on drag regions to the page, so catch the native message (WM_NCLBUTTONDBLCLK).
  win.hookWindowMessage(0x00a3, () => toggleExpanded());
}

function createTray() {
  // icon.png is drawn by scripts/make-icon.ps1; Windows scales it down to tray size.
  if (!tray) tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'icon.png')));
  tray.setToolTip('Now Playing');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show/Hide', click: togglePlayer },
    { label: 'Always on top', type: 'checkbox', checked: onTop, click: (item) => setOnTop(item.checked) },
    { label: 'Game mode (never take focus)', type: 'checkbox', checked: gameMode, click: (item) => setGameMode(item.checked) },
    { label: 'Click-through', type: 'checkbox', checked: clickThrough, click: (item) => setClickThrough(item.checked) },
    { type: 'separator' },
    { label: 'Transparent mode', type: 'checkbox', checked: transparentMode, click: (item) => setTransparentMode(item.checked) },
    { label: 'Background opacity', submenu: OPACITY_PRESETS.map(([label, v]) =>
      ({ label: `${label} (${v})`, type: 'radio', checked: bgOpacity === v, click: () => setOpacity(v) })) },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

// ---------- IPC (the only things the UI can ask for) ----------

const CONTROLS = ['playpause', 'next', 'previous'];
ipcMain.handle('media:state', () => ask('state'));
ipcMain.handle('media:control', (_e, action) =>
  CONTROLS.includes(action) ? ask(action) : { error: 'Unknown action' }); // never trust input from the renderer
ipcMain.handle('media:volume', (_e, level) =>
  Number.isInteger(level) && level >= 0 && level <= 100 ? ask('volume ' + level) : { error: 'Bad volume' });
ipcMain.on('win:toggle', toggleExpanded);

// ---------- search panel (its own window, so results don't crowd the player) ----------

const PANEL = { width: 360, height: 420, gap: 8 };
let searchWin = null;
let searchClosedAt = 0;
let themeColors = null; // [colour1, colour2] from the player, forwarded to the panel

const validQuery = (q) => typeof q === 'string' && q.trim() !== '' && q.length < 200;
const fromPanel = (e) => searchWin && e.sender === searchWin.webContents; // only the panel may use these

// Directly below the player, left edges lined up; above it if there's no room below on that screen.
function placeSearch() {
  if (!searchWin) return;
  const p = win.getBounds();
  const area = screen.getDisplayMatching(p).workArea;
  const below = p.y + p.height + PANEL.gap;
  const y = below + PANEL.height <= area.y + area.height ? below : Math.max(area.y, p.y - PANEL.height - PANEL.gap);
  searchWin.setBounds({ x: p.x, y, width: PANEL.width, height: PANEL.height });
}

function toggleSearch() {
  if (searchWin) return searchWin.close();
  // Clicking the magnifier while the panel is open first blurs (closes) it; don't reopen on that same click.
  if (Date.now() - searchClosedAt < 300) return;
  searchWin = new BrowserWindow({
    width: PANEL.width,
    height: PANEL.height,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: { preload: path.join(__dirname, 'search-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  searchWin.setAlwaysOnTop(onTop, TOP_LEVEL); // same level as the player, or it would open behind a game
  placeSearch();
  searchWin.loadFile(path.join(__dirname, 'search.html'));
  searchWin.once('ready-to-show', () => {
    searchWin.webContents.send('colors', themeColors);
    searchWin.show();
  });
  searchWin.on('blur', () => searchWin && searchWin.close()); // click outside closes it
  searchWin.on('closed', () => {
    searchWin = null;
    searchClosedAt = Date.now();
    win.webContents.send('search:open', false);
  });
  win.webContents.send('search:open', true);
}

// Apple's free iTunes Search API: no key, no account. Returns only what the panel draws.
async function searchSongs(query) {
  const url = 'https://itunes.apple.com/search?media=music&entity=song&limit=12&term=' + encodeURIComponent(query.trim());
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { error: `Search failed (${res.status})` };
    const data = await res.json();
    if (!Array.isArray(data.results)) return { error: 'Unexpected answer from search' };
    return {
      results: data.results
        .filter((r) => r.trackName)
        .map((r) => ({
          title: String(r.trackName),
          artist: String(r.artistName || ''),
          album: String(r.collectionName || ''),
          cover: String(r.artworkUrl100 || '').replace('100x100', '200x200'),
        })),
    };
  } catch {
    return { error: 'Can’t reach the search service' };
  }
}

ipcMain.on('win:search', toggleSearch);
ipcMain.on('theme:colors', (_e, colors) => {
  const isRgb = (c) => typeof c === 'string' && /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/.test(c);
  themeColors = Array.isArray(colors) && colors.length === 2 && colors.every(isRgb) ? colors : null;
  if (searchWin) searchWin.webContents.send('colors', themeColors);
});
ipcMain.handle('search:query', (e, query) => {
  if (!fromPanel(e)) return { error: 'Not allowed' };
  return validQuery(query) ? searchSongs(query) : { error: 'Type something to search' };
});
// The link is built here from plain text, so the panel can only ever open a spotify:search: link.
ipcMain.handle('search:pick', async (e, title, artist) => {
  if (!fromPanel(e) || typeof title !== 'string' || typeof artist !== 'string') return { error: 'Not allowed' };
  const query = `${title} ${artist}`.slice(0, 199);
  if (!validQuery(query)) return { error: 'Nothing to open' };
  try { await shell.openExternal('spotify:search:' + encodeURIComponent(query.trim())); } catch { return { error: 'Couldn’t open Spotify' }; }
  if (searchWin) searchWin.close(); // Spotify taking focus may already have closed it
  return {};
});
ipcMain.on('search:close', (e) => fromPanel(e) && searchWin.close());
ipcMain.on('win:hide', () => win.hide());
ipcMain.on('win:settings', showSettings);

// ---------- startup ----------

if (process.platform !== 'win32') {
  app.whenReady().then(() => { dialog.showErrorBox('Windows only', 'This player uses Windows media controls.'); app.quit(); });
} else if (!app.requestSingleInstanceLock()) {
  app.quit(); // already running: the first copy gets focused below
} else {
  app.on('second-instance', () => win && showPlayer());
  app.whenReady().then(() => {
    createWindow();
    createTray();
    tray.on('click', togglePlayer); // here, not in createTray, which runs again when the menu is rebuilt
    screen.on('display-metrics-changed', raise); // resolution/scaling change, e.g. a game switching modes
    setInterval(raise, 2500); // light safety net for when Windows drops the topmost spot without any event
  });
  app.on('before-quit', saveState);
  app.on('will-quit', () => helper && helper.kill());
}
