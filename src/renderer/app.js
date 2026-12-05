'use strict';
/* UI logic. Everything that touches the file system runs in the main process (via window.api). */

const $ = (id) => document.getElementById(id);
// `api` is global – it comes from preload.js (contextBridge)

const state = {
  valid: [],
  invalid: [],
  byId: new Map(),
  visible: [],
  current: null,
  spinning: false,
};

// ------------------------------------------------------------- Helpers
const OBF_CHARS = '#$%&?@*+=<>¤§¶';
// Brighten dark Minecraft colors a bit, otherwise they disappear on dark glass
const BRIGHTER = { '#000000': '#5c5c66', '#0000AA': '#3a3aff', '#AA0000': '#e02a2a', '#AA00AA': '#d23ad2' };
const readable = (c) => BRIGHTER[c.toUpperCase()] ?? c;

/** Render § segments as colored <span>s. */
function renderSegments(el, segments) {
  el.replaceChildren(...segments.map((s) => {
    const span = document.createElement('span');
    span.textContent = s.text;
    span.style.color = readable(s.color);
    if (s.bold) span.classList.add('b');
    if (s.italic) span.classList.add('i');
    if (s.underline) span.classList.add('u');
    if (s.strike) span.classList.add('s');
    if (s.obfuscated) { span.classList.add('obf'); span.dataset.text = s.text; }
    return span;
  }));
}

// §k = "obfuscated" text: Minecraft shows constantly changing characters
setInterval(() => {
  for (const el of document.querySelectorAll('.obf')) {
    el.textContent = [...el.dataset.text].map((c) => (c === ' ' ? c : OBF_CHARS[Math.random() * OBF_CHARS.length | 0])).join('');
  }
}, 70);

/** "1 pack", "2 packs" */
const packs = (n) => `${n} ${n === 1 ? 'pack' : 'packs'}`;

function humanSize(n) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return i ? `${n.toFixed(1)} ${units[i]}` : `${n} B`;
}

let toastTimer;
function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
}

const firstColor = (pack) => pack.segments.find((s) => s.text.trim())?.color ?? '#FFFFFF';
function setTint(color) {
  // Very dark/gray colors make ugly light -> use the default tint
  const dull = ['#000000', '#555555', '#AAAAAA', '#FFFFFF'].includes(color.toUpperCase());
  document.documentElement.style.setProperty('--tint', dull ? '#7f8cff' : color);
}

// ------------------------------------------------------------- Resolution filter
const resKey = (p) => (p.resolution ? String(p.resolution) : 'unknown');
const resLabel = (key) => (key === 'unknown' ? 'Unknown' : `${key}x`);
const overlayOk = (p) => !(state.hideOverlays && p.isOverlay);
const passesFilter = (p) => overlayOk(p) && (!state.resolutions.length || state.resolutions.includes(resKey(p)));
const filtered = () => state.valid.filter(passesFilter);
/** All packs left after the overlay filter (basis for counters). */
const available = () => state.valid.filter(overlayOk);
const overlayCount = () => state.valid.filter((p) => p.isOverlay).length;

function updateFilterUi() {
  const pill = $('filterPill');
  pill.hidden = !state.resolutions.length;
  pill.textContent = `${state.resolutions.map(resLabel).join(', ')}  ✕`;
  pill.title = 'Reset filter';
  $('roll').disabled = state.spinning || !filtered().length;
}

async function setResolutions(list) {
  // Store sorted, "unknown" last
  state.resolutions = [...new Set(list)].sort((a, b) => (Number(a) || 1e9) - (Number(b) || 1e9));
  await api.setSettings({ resolutions: state.resolutions });
  renderResGrid();
  renderList();
  updateFilterUi();
}

function renderResGrid() {
  const counts = new Map();
  for (const p of available()) counts.set(resKey(p), (counts.get(resKey(p)) ?? 0) + 1);
  // also show saved resolutions that currently have no packs (otherwise you couldn't deselect them)
  for (const k of state.resolutions) if (!counts.has(k)) counts.set(k, 0);
  const keys = [...counts.keys()].sort((a, b) => (Number(a) || 1e9) - (Number(b) || 1e9));

  const all = document.createElement('button');
  all.className = `res-chip all${state.resolutions.length ? '' : ' on'}`;
  all.innerHTML = `<b>All resolutions</b><small>${packs(available().length)}</small>`;
  all.addEventListener('click', () => setResolutions([]));

  const chips = keys.map((k) => {
    const b = document.createElement('button');
    b.className = `res-chip${state.resolutions.includes(k) ? ' on' : ''}`;
    b.innerHTML = `<b>${resLabel(k)}</b><small>${packs(counts.get(k))}</small>`;
    b.addEventListener('click', () => {
      const on = state.resolutions.includes(k);
      setResolutions(on ? state.resolutions.filter((x) => x !== k) : [...state.resolutions, k]);
    });
    return b;
  });
  $('resGrid').replaceChildren(all, ...chips);
  const n = filtered().length;
  $('resSummary').textContent = state.resolutions.length ? `${n} of ${available().length} packs active` : 'All active';
  $('overlayToggle').checked = state.hideOverlays;
  $('overlaySub').textContent = `${overlayCount()} ${overlayCount() === 1 ? 'overlay' : 'overlays'} detected (wool, swords, sky, sounds …) – ${state.hideOverlays ? 'not rolled' : 'included in rolls'}`;
}

async function setHideOverlays(on) {
  state.hideOverlays = on;
  await api.setSettings({ hideOverlays: on });
  renderResGrid();
  renderList();
  updateFilterUi();
}

function openSettings() {
  renderResGrid();
  $('settings').hidden = false;
}
const closeSettings = () => { $('settings').hidden = true; };

// ------------------------------------------------------------- Loading
async function load() {
  $('reload').classList.add('spin');
  $('count').textContent = 'Loading packs …';
  $('roll').disabled = true;
  const settings = await api.getSettings();
  state.resolutions = settings.resolutions ?? [];
  state.hideOverlays = settings.hideOverlays ?? true;
  $('subToggle').checked = settings.includeSubfolders;
  $('folderText').textContent = settings.folder;
  $('settingsFolder').textContent = settings.folder;

  const res = await api.scan();
  $('reload').classList.remove('spin');
  if (!res.ok) {
    showMessage('Could not read the folder', res.error);
    $('count').textContent = 'Error';
    return;
  }
  state.valid = res.valid;
  state.invalid = res.invalid;
  state.byId = new Map(res.valid.map((p) => [p.id, p]));
  renderList();
  if (!$('settings').hidden) renderResGrid();

  const w = $('warn');
  w.hidden = !res.invalid.length;
  w.textContent = `⚠  ${res.invalid.length} ${res.invalid.length === 1 ? 'entry' : 'entries'} ignored – details`;

  if (!res.valid.length) {
    showMessage('No packs found', 'Choose the right resource pack folder in the settings (top right).');
    return;
  }
  updateFilterUi();
  if (!state.current || !state.byId.has(state.current.id)) {
    const n = filtered().length;
    let extra = state.resolutions.length ? ` · Filter: ${state.resolutions.map(resLabel).join(', ')}` : '';
    if (state.hideOverlays && overlayCount()) extra += ` · ${overlayCount()} overlays hidden`;
    showMessage(`${packs(n)} ready`, `Press “Random Pack” or the space bar.${extra}`);
  }
}

function showMessage(title, text) {
  state.current = null;
  $('name').textContent = title;
  $('desc').textContent = text;
  $('chips').replaceChildren();
  $('icon').classList.remove('pixel');
  $('icon').src = 'logo.svg';
  $('iconWrap').classList.remove('empty');
  $('copyText').textContent = '—';
  $('copyField').disabled = true;
}

// ------------------------------------------------------------- List
const iconObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    iconObserver.unobserve(e.target);
    api.icon(e.target.dataset.id).then((src) => {
      if (src) { e.target.src = src; }
    });
  }
}, { root: $('list'), rootMargin: '200px' });

const COPY_SVG = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>';

function renderList() {
  const q = $('search').value.trim().toLowerCase();
  const base = filtered();
  state.visible = q ? base.filter((p) => p.plainName.toLowerCase().includes(q)) : base;
  const list = $('list');
  iconObserver.disconnect();

  if (!state.visible.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = q ? 'No pack matches your search.'
      : state.resolutions.length ? 'No packs with this resolution.' : 'No packs.';
    list.replaceChildren(li);
  } else {
    list.replaceChildren(...state.visible.map((p) => {
      const li = document.createElement('li');
      li.dataset.id = p.id;
      if (state.current?.id === p.id) li.classList.add('active');

      const img = document.createElement('img');
      img.className = 'thumb-img';
      img.dataset.id = p.id;
      img.alt = '';
      iconObserver.observe(img);

      const text = document.createElement('div');
      text.className = 'row-text';
      const name = document.createElement('div');
      name.className = 'row-name mc';
      renderSegments(name, p.segments);
      const sub = document.createElement('div');
      sub.className = 'row-sub';
      const badge = document.createElement('span');
      badge.className = 'res-badge';
      badge.textContent = p.resolution ? `${p.resolution}x` : '?';
      sub.append(badge);
      if (p.isOverlay) {
        sub.append(Object.assign(document.createElement('span'), { className: 'res-badge overlay', textContent: 'Overlay', title: p.overlayReason }));
      }
      sub.append(p.subfolder ? `📁 ${p.subfolder}` : (p.isZip ? 'Zip' : 'Folder'));
      text.append(name, sub);

      const copy = document.createElement('button');
      copy.className = 'row-copy';
      copy.title = 'Copy name';
      copy.innerHTML = COPY_SVG;
      copy.addEventListener('click', (ev) => { ev.stopPropagation(); copyName(p); });

      li.append(img, text, copy);
      li.addEventListener('click', () => showPack(p));
      return li;
    }));
  }
  const total = available().length;
  $('count').textContent = state.visible.length === total ? packs(total) : `${state.visible.length} of ${packs(total)}`;
}

function markActive(id, scroll) {
  for (const li of $('list').children) {
    const on = li.dataset.id === id;
    li.classList.toggle('active', on);
    if (on && scroll) li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

// ------------------------------------------------------------- Display
async function showPack(pack, { scroll = false } = {}) {
  state.current = pack;
  markActive(pack.id, scroll);
  setTint(firstColor(pack));
  renderSegments($('name'), pack.segments);
  $('copyText').textContent = pack.plainName;
  $('copyField').disabled = false;
  $('copyField').classList.remove('copied');

  const d = await api.details(pack.id);
  if (state.current !== pack || !d) return; // another pack was selected in the meantime

  renderSegments($('desc'), d.descriptionSegments);
  const img = $('icon');
  if (d.icon) {
    img.onload = () => img.classList.toggle('pixel', img.naturalWidth <= 64);
    img.src = d.icon;
    $('iconWrap').classList.remove('empty');
  } else {
    img.removeAttribute('src');
    $('iconWrap').classList.add('empty');
  }

  const chips = [
    pack.resolution ? `${pack.resolution}x` : 'Resolution ?',
    pack.isZip ? 'Zip' : 'Folder',
    pack.isZip ? humanSize(pack.size) : '… MB',
  ];
  if (d.packFormat != null) chips.push(`pack_format ${d.packFormat}`);
  if (pack.subfolder) chips.push(`📁 ${pack.subfolder}`);
  if (pack.isOverlay) chips.push('Overlay');
  const chipEls = chips.map((c) => Object.assign(document.createElement('span'), { className: 'chip', textContent: c }));
  chipEls[0].title = pack.resolutionSource === 'name' ? 'From the pack name'
    : pack.resolutionSource === 'texture' ? 'Measured from the sword/block texture' : 'Could not be detected';
  $('chips').replaceChildren(...chipEls);
  if (!pack.isZip) {
    api.size(pack.id).then((bytes) => { if (state.current === pack) chipEls[2].textContent = humanSize(bytes); });
  }

  const inner = $('heroInner');
  inner.classList.remove('reveal');
  void inner.offsetWidth; // restart the animation
  inner.classList.add('reveal');
}

// ------------------------------------------------------------- Rolling
async function roll() {
  if (state.spinning) return;
  const pool = filtered();
  if (!pool.length) { toast('No packs with this resolution – change the filter in the settings'); return; }
  const id = await api.pick();
  const final = state.byId.get(id);
  if (!final) return;

  state.spinning = true;
  $('roll').disabled = true;
  $('roll').classList.add('rolling');
  $('iconWrap').classList.add('spinning');
  $('desc').textContent = '';
  $('chips').replaceChildren();

  // "Wheel of fortune": names change slower and slower
  const delays = [...Array(9).fill(40), ...Array(5).fill(60), 90, 110, 140, 190, 260];
  for (const ms of delays) {
    const p = pool[Math.random() * pool.length | 0];
    renderSegments($('name'), p.segments);
    setTint(firstColor(p));
    await new Promise((r) => setTimeout(r, ms));
  }

  $('iconWrap').classList.remove('spinning');
  $('roll').classList.remove('rolling');
  state.spinning = false;
  updateFilterUi();
  await showPack(final, { scroll: true });
}

// ------------------------------------------------------------- Copying
async function copyName(pack = state.current) {
  if (!pack) return;
  await api.copy(pack.plainName);
  if (pack === state.current) {
    const f = $('copyField');
    f.classList.add('copied');
    $('copyAction').lastElementChild.textContent = 'Copied';
    setTimeout(() => {
      f.classList.remove('copied');
      $('copyAction').lastElementChild.textContent = 'Copy';
    }, 1600);
  }
  toast(`“${pack.plainName}” copied – paste it in Badlion with Ctrl+V`);
}

// ------------------------------------------------------------- Sheet
/** Show a list in a glass panel. items: [{title, detail}] */
function openSheet(title, sub, items) {
  $('sheetTitle').textContent = title;
  $('sheetSub').textContent = sub;
  $('sheetList').replaceChildren(...items.map((it) => {
    const li = document.createElement('li');
    li.textContent = it.title;
    const small = document.createElement('small');
    small.textContent = `→ ${it.detail}`;
    li.append(small);
    return li;
  }));
  $('sheet').hidden = false;
}
const openInvalid = () => openSheet('Ignored entries', 'Minecraft cannot load these files as a pack.',
  state.invalid.map((p) => ({ title: p.relativeName, detail: p.problem })));
const openOverlays = () => {
  const list = state.valid.filter((p) => p.isOverlay);
  openSheet('Detected overlays', `${list.length} add-on ${list.length === 1 ? 'pack' : 'packs'} that go on top of a full pack.`,
    list.map((p) => ({ title: p.plainName + (p.subfolder ? `  ·  📁 ${p.subfolder}` : ''), detail: p.overlayReason })));
};
const closeSheet = () => { $('sheet').hidden = true; };

// ------------------------------------------------------------- Events
$('roll').addEventListener('click', roll);
$('copyField').addEventListener('click', () => copyName());
$('reveal').addEventListener('click', () => api.reveal(state.current?.id ?? null));
$('folderChip').addEventListener('click', () => api.reveal(null));
$('reload').addEventListener('click', load);
$('search').addEventListener('input', renderList);
$('warn').addEventListener('click', openInvalid);
$('showOverlays').addEventListener('click', openOverlays);
$('overlayToggle').addEventListener('change', (e) => setHideOverlays(e.target.checked));
$('sheetClose').addEventListener('click', closeSheet);
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) closeSheet(); });
$('subToggle').addEventListener('change', async (e) => {
  await api.setSettings({ includeSubfolders: e.target.checked });
  load();
});
$('chooseFolder').addEventListener('click', async () => {
  if (await api.chooseFolder()) { state.current = null; load(); }
});
$('openSettings').addEventListener('click', openSettings);
$('settingsClose').addEventListener('click', closeSettings);
$('settings').addEventListener('click', (e) => { if (e.target === $('settings')) closeSettings(); });
$('filterPill').addEventListener('click', () => setResolutions([]));
for (const b of document.querySelectorAll('[data-win]')) {
  b.addEventListener('click', () => api.window[b.dataset.win]());
}
window.addEventListener('blur', () => document.body.classList.add('inactive'));
window.addEventListener('focus', () => document.body.classList.remove('inactive'));
document.querySelector('.titlebar').addEventListener('dblclick', (e) => {
  if (!e.target.closest('button, label')) api.window.toggleMaximize();
});

document.addEventListener('keydown', (e) => {
  const inInput = e.target === $('search');
  if (e.key === 'Escape') {
    if (!$('sheet').hidden) closeSheet();
    else if (!$('settings').hidden) closeSettings();
    else $('search').blur();
    return;
  }
  if (e.key === 'F5') { e.preventDefault(); load(); return; }
  if (e.ctrlKey && e.key === ',') { e.preventDefault(); openSettings(); return; }
  if (!$('settings').hidden || !$('sheet').hidden) return; // panel open: no roll shortcuts
  if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); $('search').focus(); return; }
  if (inInput) return;
  if (e.code === 'Space') { e.preventDefault(); roll(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'c' && !String(window.getSelection())) { e.preventDefault(); copyName(); }
});

// ------------------------------------------------------------- Updates
let updateState = { state: 'idle' };

function renderUpdate(s) {
  updateState = s;
  const pill = $('updatePill');
  const title = $('updateTitle');
  const sub = $('updateSub');
  const btn = $('updateAction');
  pill.className = 'update-pill';
  pill.hidden = true;
  btn.disabled = false;
  btn.textContent = 'Check for updates';

  switch (s.state) {
    case 'checking':
      sub.textContent = 'Checking for updates …';
      btn.disabled = true;
      break;
    case 'latest':
      sub.textContent = 'You have the latest version. ✓';
      break;
    case 'downloading':
      pill.hidden = false;
      pill.innerHTML = `<span>⬇ Update ${s.percent ?? 0} %</span><span class="bar" style="width:${s.percent ?? 0}%"></span>`;
      pill.title = `Downloading version ${s.version}`;
      sub.textContent = `Downloading version ${s.version} in the background (${s.percent ?? 0} %).`;
      btn.disabled = true;
      break;
    case 'ready':
      pill.hidden = false;
      pill.classList.add('ready');
      pill.textContent = '↻ Restart to update';
      pill.title = `Version ${s.version} is ready`;
      sub.textContent = `Version ${s.version} is ready – it will be installed the next time you close the app at the latest.`;
      btn.textContent = 'Restart now';
      break;
    case 'available-portable':
      pill.hidden = false;
      pill.textContent = `✨ Version ${s.version} available`;
      pill.title = 'Open download page';
      sub.textContent = `Version ${s.version} is available. The portable version can't replace itself – please download it again (or use the installer, which updates automatically).`;
      btn.textContent = 'Open download';
      break;
    case 'error':
      sub.textContent = `Update check failed: ${s.message ?? 'unknown error'}`;
      break;
    case 'disabled':
      sub.textContent = s.message ?? 'Updates are disabled.';
      btn.disabled = true;
      break;
    default:
      break;
  }
}

function updateAction() {
  if (updateState.state === 'ready') api.update.install();
  else if (updateState.state === 'available-portable') api.update.openReleases(updateState.url);
  else api.update.check();
}

$('updatePill').addEventListener('click', updateAction);
$('updateAction').addEventListener('click', updateAction);
api.update.onStatus(renderUpdate);
api.update.status().then(renderUpdate);
api.appInfo().then((info) => {
  $('appVersion').textContent = `Version ${info.version}${info.portable ? ' · Portable' : ''}`;
  if (info.portable) $('updateTitle').textContent = 'Update notifications';
});

load();
