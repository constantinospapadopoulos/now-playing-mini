// UI logic. Talks to the main process only through window.media and window.win (see preload.js).

const $ = (id) => document.getElementById(id);

let state = {};     // last answer: { isPlaying, progressMs, durationMs, title, artist, album, art }
let fetchedAt = 0;  // when we got it, so progress can tick forward between polls
let seq = 0;        // ignore slow responses that arrive after a newer one

const fmt = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

let msgTimer;
function toast(text) {
  $('msg').textContent = text;
  $('msg').classList.add('show');
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => $('msg').classList.remove('show'), 4000);
}

// Show a placeholder in place of a song.
function showIdle(title, subtitle) {
  state = {};
  document.body.classList.add('idle');
  document.body.classList.remove('playing');
  if (theme === 'album') clearTheme();
  $('title').textContent = title;
  $('artist').textContent = subtitle;
  $('album').textContent = '';
  $('artImg').removeAttribute('src');
  $('bg').style.backgroundImage = '';
}

function render(s) {
  if (s.error) return toast(s.error); // keep showing the last good state
  if (s.noSpotify) return showIdle('Spotify isn’t open', 'Open the Spotify app on this PC');
  if (s.nothing) return showIdle('Nothing playing', 'Start something in Spotify');

  state = s;
  document.body.classList.remove('idle');
  document.body.classList.toggle('noprogress', !s.durationMs); // some content reports no length
  $('title').textContent = $('title').title = s.title;
  $('artist').textContent = $('artist').title = s.artist;
  $('album').textContent = s.album;
  if ($('artImg').getAttribute('src') !== s.art) {
    if (s.art) $('artImg').src = s.art; else $('artImg').removeAttribute('src');
    $('bg').style.backgroundImage = s.art ? `url("${s.art}")` : '';
  }
  showPlaying(s.isPlaying);
  tick();
}

// ---------- theme colours ----------

let theme = 'album'; // set by main: 'album' (cover colours) or 'desktop' (screen colours)

// Two theme colours from an image (cover or screen snapshot): the most colourful tones of its left and
// right halves. style.css softens them and blends them into a gradient.
function themeFrom(img) {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  ctx.canvas.width = ctx.canvas.height = 24;
  ctx.drawImage(img, 0, 0, 24, 24);
  const d = ctx.getImageData(0, 0, 24, 24).data;
  const halves = [[0, 0, 0, 0], [0, 0, 0, 0]]; // r, g, b, total weight
  for (let i = 0; i < d.length; i += 4) {
    const h = halves[(i / 4) % 24 < 12 ? 0 : 1];
    const w = (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])) ** 2 + 1; // favour colourful pixels
    h[0] += d[i] * w; h[1] += d[i + 1] * w; h[2] += d[i + 2] * w; h[3] += w;
  }
  const colors = halves.map(([r, g, b, total]) => `rgb(${r / total | 0}, ${g / total | 0}, ${b / total | 0})`);
  colors.forEach((c, i) => document.body.style.setProperty(i ? '--cover2' : '--cover', c));
  window.win.themeColors(colors); // so the search panel matches
}

function clearTheme() {
  document.body.style.removeProperty('--cover');
  document.body.style.removeProperty('--cover2');
  window.win.themeColors(null);
}

$('artImg').onload = () => { if (theme === 'album') themeFrom($('artImg')); };

window.win.onTheme((next) => {
  theme = next;
  if (theme === 'album') $('artImg').getAttribute('src') ? themeFrom($('artImg')) : clearTheme();
});

window.win.onDesktopFrame((dataUrl) => {
  const img = new Image();
  img.onload = () => { if (theme === 'desktop') themeFrom(img); };
  img.src = dataUrl;
});

function showPlaying(playing) {
  document.body.classList.toggle('playing', playing); // background drifts only while music plays
  $('playPause').classList.toggle('playing', playing);
  $('playPause').setAttribute('aria-label', playing ? 'Pause' : 'Play');
}

// Where the song is now: last reported position plus time since, if playing.
const position = () =>
  Math.min(state.durationMs, state.progressMs + (state.isPlaying ? Date.now() - fetchedAt : 0));

// Runs every second: estimate progress locally so the bar moves smoothly between 3 s polls.
function tick() {
  if (!state.durationMs) return;
  const pos = position();
  $('fill').style.width = `${(pos / state.durationMs) * 100}%`;
  $('elapsed').textContent = fmt(pos);
  $('remaining').textContent = '-' + fmt(state.durationMs - pos);
}

let holdUntil = 0; // after play/pause, Windows reports the old state for a moment: don't let it flip the icon back

async function refresh() {
  if (Date.now() < holdUntil) return;
  const id = ++seq;
  const s = await window.media.getState();
  if (id !== seq) return;
  fetchedAt = Date.now();
  if ('volume' in s && Date.now() > volHoldUntil) showVolume(s.volume); // picks up Volume Mixer changes
  render(s);
}

// ---------- volume (Spotify's own slider in the Windows Volume Mixer) ----------

let volume = null;     // 0-100, or null while Spotify has no sound session (closed, or hasn't played yet)
let unmuteTo = 50;     // level to go back to when un-muting
let volHoldUntil = 0;  // just after a change, polls may still carry the old level: don't let the slider jump back

function showVolume(v) {
  volume = v;
  if (v > 0) unmuteTo = v;
  $('vol').disabled = $('mute').disabled = v === null;
  if (v !== null) $('vol').value = v;
  $('vol').style.setProperty('--vol', `${v || 0}%`); // filled part of the track
  $('volume').dataset.level = v === null ? 'none' : v === 0 ? 'muted' : v < 50 ? 'low' : 'high';
  $('mute').setAttribute('aria-label', v === 0 ? 'Unmute' : 'Mute');
}

// Send at most one change at a time, always the newest, ~50 ms apart; a drag fires far more often than that.
let volSending = false, volNext = null;
async function sendVolume() {
  if (volSending) return;
  volSending = true;
  while (volNext !== null) {
    const v = volNext;
    volNext = null;
    const r = await window.media.setVolume(v);
    if (r.error) toast(r.error);
    await new Promise((done) => setTimeout(done, 50));
  }
  volSending = false;
}

function setVolume(v) {
  if (volume === null) return;
  v = Math.max(0, Math.min(100, Math.round(v)));
  volHoldUntil = Date.now() + 1000;
  showVolume(v);
  volNext = v;
  sendVolume();
}

async function control(action) {
  const r = await window.media.control(action);
  if (r.error) toast(r.error);
  refresh();
  setTimeout(refresh, 600); // Spotify takes a moment to report the new track
}

// ---------- wire up ----------

$('playPause').onclick = () => {
  // Flip the icon right away; the refresh after the click corrects it if Spotify didn't follow.
  if (state.durationMs) { state.progressMs = position(); fetchedAt = Date.now(); } // freeze the bar where it is
  state.isPlaying = !state.isPlaying;
  seq++; // a poll already on its way back has the old state: ignore it
  holdUntil = Date.now() + 1000;
  showPlaying(state.isPlaying);
  control('playpause');
  setTimeout(refresh, 1100); // first real check once Windows has caught up
};
$('prev').onclick = () => control('previous');
$('next').onclick = () => control('next');
$('toggle').onclick = () => window.win.toggle();
$('close').onclick = () => window.win.hide();
$('settings').onclick = () => window.win.settings();
$('vol').oninput = () => setVolume(+$('vol').value); // drag, click or arrow keys
$('mute').onclick = () => setVolume(volume > 0 ? 0 : unmuteTo);
$('app').addEventListener('wheel', (e) => {
  if (volume === null) return;
  e.preventDefault();
  setVolume(volume + (e.deltaY < 0 ? 5 : -5));
}, { passive: false });

$('search').onclick = () => window.win.toggleSearch(); // results open in their own panel (search.html)
window.win.onSearchOpen((open) => document.body.classList.toggle('searching', open));
let switchTimer;
window.win.onExpanded((expanded) => {
  const body = document.body.classList;
  body.toggle('tall', expanded); // card height animates now (see style.css)
  body.add('switching');         // fade content out...
  clearTimeout(switchTimer);
  switchTimer = setTimeout(() => { // ...swap layout while invisible, then fade back in
    body.toggle('expanded', expanded);
    body.remove('switching');
  }, 120);
});

// Transparent mode: main says whether it's on and how strong the white tint is; style.css does the rest.
window.win.onLook(({ transparent, opacity }) => {
  document.body.classList.toggle('transparent-mode', transparent);
  document.body.style.setProperty('--tint', opacity);
});
window.win.onHover((inside) => document.body.classList.toggle('hovering', inside));

refresh();
setInterval(refresh, 3000);
setInterval(tick, 1000);
