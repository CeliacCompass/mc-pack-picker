'use strict';
/* Oberflächen-Logik. Alles Dateisystem-Zeug läuft im Hauptprozess (über window.api). */

const $ = (id) => document.getElementById(id);
// `api` ist global – kommt aus preload.js (contextBridge)

const state = {
  valid: [],
  invalid: [],
  byId: new Map(),
  visible: [],
  current: null,
  spinning: false,
};

// ------------------------------------------------------------- Helfer
const OBF_CHARS = '#$%&?@*+=<>¤§¶';
// Dunkle Minecraft-Farben leicht aufhellen, sonst verschwinden sie auf dunklem Glas
const BRIGHTER = { '#000000': '#5c5c66', '#0000AA': '#3a3aff', '#AA0000': '#e02a2a', '#AA00AA': '#d23ad2' };
const readable = (c) => BRIGHTER[c.toUpperCase()] ?? c;

/** §-Segmente als farbige <span>s rendern. */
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

// §k = "verschleierter" Text: Minecraft zeigt ständig wechselnde Zeichen
setInterval(() => {
  for (const el of document.querySelectorAll('.obf')) {
    el.textContent = [...el.dataset.text].map((c) => (c === ' ' ? c : OBF_CHARS[Math.random() * OBF_CHARS.length | 0])).join('');
  }
}, 70);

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
  // Sehr dunkle/graue Farben geben kein schönes Licht -> Standard-Grün
  const dull = ['#000000', '#555555', '#AAAAAA', '#FFFFFF'].includes(color.toUpperCase());
  document.documentElement.style.setProperty('--tint', dull ? '#7f8cff' : color);
}

// ------------------------------------------------------------- Auflösungs-Filter
const resKey = (p) => (p.resolution ? String(p.resolution) : 'unknown');
const resLabel = (key) => (key === 'unknown' ? 'Unbekannt' : `${key}x`);
const overlayOk = (p) => !(state.hideOverlays && p.isOverlay);
const passesFilter = (p) => overlayOk(p) && (!state.resolutions.length || state.resolutions.includes(resKey(p)));
const filtered = () => state.valid.filter(passesFilter);
/** Alle Packs, die nach dem Overlay-Filter übrig sind (Basis für Zähler). */
const available = () => state.valid.filter(overlayOk);
const overlayCount = () => state.valid.filter((p) => p.isOverlay).length;

function updateFilterUi() {
  const pill = $('filterPill');
  pill.hidden = !state.resolutions.length;
  pill.textContent = `${state.resolutions.map(resLabel).join(', ')}  ✕`;
  pill.title = 'Filter zurücksetzen';
  $('roll').disabled = state.spinning || !filtered().length;
}

async function setResolutions(list) {
  // Sortiert speichern, "unknown" ans Ende
  state.resolutions = [...new Set(list)].sort((a, b) => (Number(a) || 1e9) - (Number(b) || 1e9));
  await api.setSettings({ resolutions: state.resolutions });
  renderResGrid();
  renderList();
  updateFilterUi();
}

function renderResGrid() {
  const counts = new Map();
  for (const p of available()) counts.set(resKey(p), (counts.get(resKey(p)) ?? 0) + 1);
  // auch gespeicherte, aktuell nicht vorhandene Auflösungen zeigen (sonst kann man sie nicht abwählen)
  for (const k of state.resolutions) if (!counts.has(k)) counts.set(k, 0);
  const keys = [...counts.keys()].sort((a, b) => (Number(a) || 1e9) - (Number(b) || 1e9));

  const all = document.createElement('button');
  all.className = `res-chip all${state.resolutions.length ? '' : ' on'}`;
  all.innerHTML = `<b>Alle Auflösungen</b><small>${available().length} Packs</small>`;
  all.addEventListener('click', () => setResolutions([]));

  const chips = keys.map((k) => {
    const b = document.createElement('button');
    b.className = `res-chip${state.resolutions.includes(k) ? ' on' : ''}`;
    b.innerHTML = `<b>${resLabel(k)}</b><small>${counts.get(k)} Packs</small>`;
    b.addEventListener('click', () => {
      const on = state.resolutions.includes(k);
      setResolutions(on ? state.resolutions.filter((x) => x !== k) : [...state.resolutions, k]);
    });
    return b;
  });
  $('resGrid').replaceChildren(all, ...chips);
  const n = filtered().length;
  $('resSummary').textContent = state.resolutions.length ? `${n} von ${available().length} Packs aktiv` : 'Alle aktiv';
  $('overlayToggle').checked = state.hideOverlays;
  $('overlaySub').textContent = `${overlayCount()} Overlays erkannt (Wolle, Schwerter, Himmel, Sounds …) – ${state.hideOverlays ? 'werden nicht gewürfelt' : 'werden mitgewürfelt'}`;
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

// ------------------------------------------------------------- Laden
async function load() {
  $('reload').classList.add('spin');
  $('count').textContent = 'Lade Packs …';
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
    showMessage('Ordner konnte nicht gelesen werden', res.error);
    $('count').textContent = 'Fehler';
    return;
  }
  state.valid = res.valid;
  state.invalid = res.invalid;
  state.byId = new Map(res.valid.map((p) => [p.id, p]));
  renderList();
  if (!$('settings').hidden) renderResGrid();

  const w = $('warn');
  w.hidden = !res.invalid.length;
  w.textContent = `⚠  ${res.invalid.length} Einträge ignoriert – Details`;

  if (!res.valid.length) {
    showMessage('Keine Packs gefunden', 'Wähle oben rechts den richtigen Resourcepack-Ordner.');
    return;
  }
  updateFilterUi();
  if (!state.current || !state.byId.has(state.current.id)) {
    const n = filtered().length;
    let extra = state.resolutions.length ? ` · Filter: ${state.resolutions.map(resLabel).join(', ')}` : '';
    if (state.hideOverlays && overlayCount()) extra += ` · ${overlayCount()} Overlays ausgeblendet`;
    showMessage(`${n} Packs bereit`, `Drück auf „Zufälliges Pack“ oder die Leertaste.${extra}`);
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

// ------------------------------------------------------------- Liste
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
    li.textContent = q ? 'Kein Pack passt zur Suche.'
      : state.resolutions.length ? 'Keine Packs mit dieser Auflösung.' : 'Keine Packs.';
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
      sub.append(p.subfolder ? `📁 ${p.subfolder}` : (p.isZip ? 'Zip' : 'Ordner'));
      text.append(name, sub);

      const copy = document.createElement('button');
      copy.className = 'row-copy';
      copy.title = 'Namen kopieren';
      copy.innerHTML = COPY_SVG;
      copy.addEventListener('click', (ev) => { ev.stopPropagation(); copyName(p); });

      li.append(img, text, copy);
      li.addEventListener('click', () => showPack(p));
      return li;
    }));
  }
  const total = available().length;
  $('count').textContent = state.visible.length === total ? `${total} Packs` : `${state.visible.length} von ${total} Packs`;
}

function markActive(id, scroll) {
  for (const li of $('list').children) {
    const on = li.dataset.id === id;
    li.classList.toggle('active', on);
    if (on && scroll) li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

// ------------------------------------------------------------- Anzeige
async function showPack(pack, { scroll = false } = {}) {
  state.current = pack;
  markActive(pack.id, scroll);
  setTint(firstColor(pack));
  renderSegments($('name'), pack.segments);
  $('copyText').textContent = pack.plainName;
  $('copyField').disabled = false;
  $('copyField').classList.remove('copied');

  const d = await api.details(pack.id);
  if (state.current !== pack || !d) return; // inzwischen anderes Pack gewählt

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
    pack.resolution ? `${pack.resolution}x` : 'Auflösung ?',
    pack.isZip ? 'Zip' : 'Ordner',
    pack.isZip ? humanSize(pack.size) : '… MB',
  ];
  if (d.packFormat != null) chips.push(`pack_format ${d.packFormat}`);
  if (pack.subfolder) chips.push(`📁 ${pack.subfolder}`);
  if (pack.isOverlay) chips.push('Overlay');
  const chipEls = chips.map((c) => Object.assign(document.createElement('span'), { className: 'chip', textContent: c }));
  chipEls[0].title = pack.resolutionSource === 'name' ? 'Aus dem Pack-Namen'
    : pack.resolutionSource === 'textur' ? 'Gemessen an der Schwert-/Block-Textur' : 'Nicht erkennbar';
  $('chips').replaceChildren(...chipEls);
  if (!pack.isZip) {
    api.size(pack.id).then((bytes) => { if (state.current === pack) chipEls[2].textContent = humanSize(bytes); });
  }

  const inner = $('heroInner');
  inner.classList.remove('reveal');
  void inner.offsetWidth; // Animation neu starten
  inner.classList.add('reveal');
}

// ------------------------------------------------------------- Würfeln
async function roll() {
  if (state.spinning) return;
  const pool = filtered();
  if (!pool.length) { toast('Keine Packs mit dieser Auflösung – Filter in den Einstellungen ändern'); return; }
  const id = await api.pick();
  const final = state.byId.get(id);
  if (!final) return;

  state.spinning = true;
  $('roll').disabled = true;
  $('roll').classList.add('rolling');
  $('iconWrap').classList.add('spinning');
  $('desc').textContent = '';
  $('chips').replaceChildren();

  // "Glücksrad": Namen wechseln immer langsamer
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

// ------------------------------------------------------------- Kopieren
async function copyName(pack = state.current) {
  if (!pack) return;
  await api.copy(pack.plainName);
  if (pack === state.current) {
    const f = $('copyField');
    f.classList.add('copied');
    $('copyAction').lastElementChild.textContent = 'Kopiert';
    setTimeout(() => {
      f.classList.remove('copied');
      $('copyAction').lastElementChild.textContent = 'Kopieren';
    }, 1600);
  }
  toast(`„${pack.plainName}“ kopiert – in Badlion mit Strg+V einfügen`);
}

// ------------------------------------------------------------- Sheet
/** Liste in einem Glas-Panel zeigen. items: [{title, detail}] */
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
const openInvalid = () => openSheet('Ignorierte Einträge', 'Diese Dateien kann Minecraft nicht als Pack laden.',
  state.invalid.map((p) => ({ title: p.relativeName, detail: p.problem })));
const openOverlays = () => {
  const list = state.valid.filter((p) => p.isOverlay);
  openSheet('Erkannte Overlays', `${list.length} Zusatz-Packs, die man über ein richtiges Pack legt.`,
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
  if (!$('settings').hidden || !$('sheet').hidden) return; // Panel offen: keine Würfel-Tasten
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
  btn.textContent = 'Nach Updates suchen';

  switch (s.state) {
    case 'checking':
      sub.textContent = 'Suche nach Updates …';
      btn.disabled = true;
      break;
    case 'latest':
      sub.textContent = 'Du hast die neueste Version. ✓';
      break;
    case 'downloading':
      pill.hidden = false;
      pill.innerHTML = `<span>⬇ Update ${s.percent ?? 0} %</span><span class="bar" style="width:${s.percent ?? 0}%"></span>`;
      pill.title = `Version ${s.version} wird geladen`;
      sub.textContent = `Version ${s.version} wird im Hintergrund geladen (${s.percent ?? 0} %).`;
      btn.disabled = true;
      break;
    case 'ready':
      pill.hidden = false;
      pill.classList.add('ready');
      pill.textContent = '↻ Neu starten & aktualisieren';
      pill.title = `Version ${s.version} ist bereit`;
      sub.textContent = `Version ${s.version} ist bereit – wird spätestens beim nächsten Schliessen installiert.`;
      btn.textContent = 'Jetzt neu starten';
      break;
    case 'available-portable':
      pill.hidden = false;
      pill.textContent = `✨ Version ${s.version} verfügbar`;
      pill.title = 'Download-Seite öffnen';
      sub.textContent = `Version ${s.version} ist verfügbar. Die portable Version kann sich nicht selbst ersetzen – bitte neu herunterladen (oder den Installer nutzen, der sich automatisch aktualisiert).`;
      btn.textContent = 'Download öffnen';
      break;
    case 'error':
      sub.textContent = `Update-Prüfung fehlgeschlagen: ${s.message ?? 'unbekannter Fehler'}`;
      break;
    case 'disabled':
      sub.textContent = s.message ?? 'Updates sind deaktiviert.';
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
  if (info.portable) $('updateTitle').textContent = 'Update-Hinweise';
});

load();
