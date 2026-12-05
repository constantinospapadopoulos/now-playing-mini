// Search panel logic. Talks to the main process only through window.search (see search-preload.js).

const $ = (id) => document.getElementById(id);

let results = [];  // [{ title, artist, album, cover }]
let selected = -1; // highlighted row, for the arrow keys
let timer;         // debounce: search ~300 ms after the last keypress
let seq = 0;       // ignore answers to older searches

const setStatus = (text) => { $('status').textContent = text; };

async function runSearch(query) {
  const id = ++seq;
  const r = await window.search.search(query);
  if (id !== seq) return;
  results = r.results || [];
  selected = results.length ? 0 : -1;
  renderList();
  setStatus(r.error || (results.length ? '' : 'No results'));
}

// Built with textContent (never innerHTML), since titles come from the internet.
function renderList() {
  $('list').replaceChildren(...results.map((r, i) => {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    const img = document.createElement('img');
    img.alt = '';
    if (r.cover) img.src = r.cover;
    const text = document.createElement('div');
    text.className = 'text';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = title.title = r.title;
    const artist = document.createElement('div');
    artist.className = 'artist';
    artist.textContent = artist.title = r.album ? `${r.artist} · ${r.album}` : r.artist;
    text.append(title, artist);
    li.append(img, text);
    li.onclick = () => pick(i);
    li.onmousemove = () => select(i);
    return li;
  }));
  select(selected);
}

function select(i) {
  selected = i;
  [...$('list').children].forEach((li, n) => {
    li.classList.toggle('sel', n === i);
    li.setAttribute('aria-selected', n === i);
  });
  const li = $('list').children[i];
  if (li) li.scrollIntoView({ block: 'nearest' });
}

// ---------- recent searches: the last songs you picked, shown while the search box is empty ----------
// Kept in this panel's localStorage (stays on this PC, survives restarts).

const RECENT_KEY = 'recent';
const MAX_RECENT = 8;

function loadRecent() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY));
    return Array.isArray(list) ? list.filter((r) => r && typeof r.title === 'string') : [];
  } catch { return []; }
}

function saveRecent(r) {
  const same = (x) => x.title === r.title && x.artist === r.artist;
  const list = [r, ...loadRecent().filter((x) => !same(x))].slice(0, MAX_RECENT); // newest first, no repeats
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch {}
}

function showRecent() {
  seq++; // drop any search still on its way
  results = loadRecent();
  selected = results.length ? 0 : -1;
  renderList();
  setStatus(results.length ? 'Recent' : 'Type to search');
  $('clear').hidden = !results.length;
}

$('clear').onclick = () => {
  try { localStorage.removeItem(RECENT_KEY); } catch {}
  showRecent();
  $('q').focus();
};

async function pick(i) {
  const r = results[i];
  if (!r) return;
  saveRecent(r); // saved now: the panel closes as soon as Spotify opens
  const res = await window.search.openResult(r.title, r.artist);
  if (res && res.error) setStatus(res.error);
}

$('q').oninput = () => {
  clearTimeout(timer);
  const query = $('q').value.trim();
  if (!query) return showRecent();
  $('clear').hidden = true;
  setStatus('Searching…'); // keep the old results visible meanwhile
  timer = setTimeout(() => runSearch(query), 300);
};

document.onkeydown = (e) => {
  if (e.key === 'Escape') window.search.close();
  else if (e.key === 'ArrowDown' && results.length) { e.preventDefault(); select(Math.min(results.length - 1, selected + 1)); }
  else if (e.key === 'ArrowUp' && results.length) { e.preventDefault(); select(Math.max(0, selected - 1)); }
  else if (e.key === 'Enter') pick(selected);
};

// Same theme colours as the player (album or dynamic desktop).
window.search.onColors((colors) => {
  if (colors) colors.forEach((c, i) => document.body.style.setProperty(i ? '--cover2' : '--cover', c));
  else ['--cover', '--cover2'].forEach((p) => document.body.style.removeProperty(p));
});

showRecent();
$('q').focus();
