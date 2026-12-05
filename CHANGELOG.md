# Bug fixes

Notable bugs found while building Now Playing Mini, what caused them, and how they were fixed.

## Album art

**Cover showed as a blank square**
- *Cause:* Windows hands over the cover as a WinRT stream. PowerShell couldn't pick the right `AsStreamForRead` overload for that type on its own, so reading the image failed silently.
- *Fix:* `media.ps1` looks up the exact overload by parameter type (`IInputStream`) with reflection and invokes it directly.

**Spotify logo strip under the cover**
- *Cause:* Spotify pads its thumbnail with transparent space and puts its logo underneath, so the cover appeared shrunk with a logo bar.
- *Fix:* the helper scans the image's alpha channel to find the opaque square and crops to it before sending it to the UI.

**Cover sometimes missing right after a track change**
- *Cause:* Spotify may not have the new cover ready yet, and the empty result was cached for the whole song.
- *Fix:* only successful reads are cached, so the next poll picks the cover up.

## Playback controls

**Play and pause icons both visible at once**
- *Cause:* the `hidden` attribute has no effect on `<svg>` elements.
- *Fix:* the button gets a `playing` class, and CSS decides which icon shows.

**Play/pause icon jittered after clicking**
- *Cause:* a status poll already in flight came back with the old state and flipped the icon back for a moment.
- *Fix:* the icon updates immediately on click. A sequence counter discards replies to older polls, and polls are ignored for one second while Windows catches up.

## Window

**Choppy expand/collapse animation**
- *Cause:* resizing a transparent window frame by frame is slow on Windows.
- *Fix:* the card's height animates in CSS, and the window is resized only once: before growing, or after the card has finished shrinking. The content fades out while the layout swaps.

**Double-click to expand didn't work**
- *Cause:* on Windows, draggable regions swallow double-click events, so the page never receives them.
- *Fix:* the main process hooks the native `WM_NCLBUTTONDBLCLK` message instead.

**Player could open off-screen**
- *Cause:* the saved position pointed at a monitor that was no longer connected.
- *Fix:* the saved position is only used if it's inside a connected display's work area.

**Window disappeared behind fullscreen games**
- *Cause:* the `floating` always-on-top level ranks below borderless fullscreen games, and Windows can silently drop a window's topmost spot (alt-tab, display mode changes).
- *Fix:* the player uses the highest level, `screen-saver`. It re-asserts on-top on blur, show, restore and display changes, plus a light 2.5-second safety timer.

**Opening or clicking the player pulled focus away from games**
- *Cause:* a normal `show()` activates the window, which can make games minimize or ignore input.
- *Fix:* the window is always shown with `showInactive()`, and a tray **Game mode** makes it non-focusable while buttons still respond to clicks.

## Search panel

**Clicking the search button while the panel was open reopened it**
- *Cause:* the click first blurred, and so closed, the panel; the same click then opened it again.
- *Fix:* the panel isn't reopened within 300 ms of closing.

**Search panel opened behind games**
- *Cause:* it used a lower always-on-top level than the player.
- *Fix:* it uses the same level as the player.

**"Clear" button for recent searches never hid**
- *Cause:* the shared button style sets `display: grid`, which overrides the `[hidden]` attribute.
- *Fix:* an explicit `#clear[hidden] { display: none; }` rule.

## Volume

**Slider jumped back while dragging**
- *Cause:* the regular status poll carried the old volume level while the new one was still being applied.
- *Fix:* polls don't move the slider for one second after a change.

**Dragging could restart the media helper**
- *Cause:* a drag fires dozens of changes per second, and the helper is restarted when too many requests pile up.
- *Fix:* only one volume change is in flight at a time, always the newest value, sent about every 50 ms.

**Errors when Spotify hadn't played anything yet**
- *Cause:* Spotify only gets a Windows audio session once it plays something.
- *Fix:* the helper returns `null` instead of an error, and the slider shows as disabled until a session exists.

## Transparent mode

**Faint outline around the window**
- *Cause:* the operating system's window shadow showed as an outline around the transparent window.
- *Fix:* the window is created with `hasShadow: false` and a fully transparent background colour.

**Hover fade didn't trigger over the background**
- *Cause:* Windows doesn't send mouse movement to the page over draggable areas, so CSS `:hover` never fired there.
- *Fix:* while transparent mode is on, the main process checks the cursor position ten times a second and tells the page when it enters or leaves.

**Secondary text unreadable on bright backgrounds**
- *Cause:* the tinted grey used for artist and time labels blended into light backgrounds.
- *Fix:* those labels switch to white with a soft text shadow in transparent mode.

## Project

**Player and search panel failed to load after moving the code into `src/`**
- *Cause:* `loadFile('index.html')` resolves against the app's root folder, not the script's folder.
- *Fix:* both windows load their pages with `path.join(__dirname, ...)`.
