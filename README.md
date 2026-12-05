<p align="center">
  <img src="build/icon.png" width="128" alt="MC Pack Picker logo">
</p>

<h1 align="center">MC Pack Picker</h1>

<p align="center">
  Rolls a <b>random Minecraft resource pack</b> from your folder – in a liquid glass design.<br>
  Made for PvP players with way too many packs. 🎲
</p>

<p align="center">
  <a href="https://github.com/CeliacCompass/mc-pack-picker/releases"><b>⬇ Download (Windows)</b></a>
</p>

> [!NOTE]
> **Beta:** The app works, but it's still young. Please report bugs or ideas as an
> [issue](https://github.com/CeliacCompass/mc-pack-picker/issues).

![Screenshot](docs/screenshot.png)

## What it does

Your `resourcepacks` folder is the "database" – no importing, no copies.
Drop in a new pack → press `F5` → it's included. Works with any client that uses the regular
Minecraft folder (`%APPDATA%\.minecraft\resourcepacks`), e.g. **Badlion Client 1.8.9**.

1. **Roll** – button or `Space`
2. Click the **name field** → the name is copied (or `Ctrl`+`C`)
3. In your client, open the resource pack menu, click the search box → `Ctrl`+`V`

## Features

- 🎲 **Random without repeats** – the last ~20 packs won't be picked again right away
- 🎨 **Colored names like in-game** – `§` color codes, bold, italic, animated `§k` + `pack.png` icon
- 📐 **Resolution filter** – e.g. only roll 16x and 32x. Detected from the name (“[32x]”),
  otherwise from the actual pixel width of the sword in the pack (for PvP packs the label almost
  always refers to the sword), otherwise from block textures
- 🧩 **Overlays hidden by default** – wool, sword, sky and sound packs are detected
  (“Overlay” in the name or fewer than 30 textures) and not rolled. Can be turned off.
- 📁 **Subfolders** are included; the same pack in several folders only counts once
- 🔎 **Search** across all packs (`Ctrl`+`F`), copy button on every row
- ⚠️ **Broken entries** (`.rar`, zip with a nested folder …) are detected and explained
- ⚡ **Fast** – a custom zip reader only reads the table of contents: 500+ packs in ~1 s, cached after that
- 🔄 **Automatic updates** via GitHub Releases

## Install

[Releases](https://github.com/CeliacCompass/mc-pack-picker/releases) has two versions:

| File | Use it for |
|---|---|
| `MC-Pack-Picker-Setup-….exe` | **Recommended.** Installer with Start menu & desktop shortcuts. **Updates itself automatically** – new versions are downloaded in the background and installed on restart |
| `MC-Pack-Picker-Portable-….exe` | Run without installing. Can't replace itself – only shows a notice when a new version is available |

> [!WARNING]
> The EXEs are **not code-signed**, so Windows SmartScreen warns on first launch:
> “More info” → “Run anyway”. If you don't trust that, you can run the app
> from source instead (see below).

Windows 10/11 (64-bit) only. The glass effect needs Windows 11.

## Run from source

Requires [Node.js](https://nodejs.org) 20+.

```powershell
git clone https://github.com/CeliacCompass/mc-pack-picker.git
cd mc-pack-picker
npm install
npm start        # start the app
npm test         # run tests
npm run icons    # re-render the logo from build/icon.svg
npm run dist     # build the EXEs -> dist/
```

## Publishing a new version

Installed apps pick up new releases automatically (on start and every 4 hours).
For that, every release must include the **Setup EXE, its `.blockmap` and `latest.yml`**:

```powershell
npm version 1.1.0-beta.3 --no-git-tag-version   # bump the version
npm test
npm run dist                                      # builds dist/ incl. latest.yml
git commit -am "Version 1.1.0-beta.3"; git push
gh release create v1.1.0-beta.3 --prerelease --title "v1.1.0-beta.3" --notes "What's new …" `
  dist/MC-Pack-Picker-Setup-1.1.0-beta.3.exe dist/MC-Pack-Picker-Setup-1.1.0-beta.3.exe.blockmap `
  dist/latest.yml dist/MC-Pack-Picker-Portable-1.1.0-beta.3.exe
```

Beta versions (`-beta.N`) also receive beta updates; from a stable version (e.g. `1.2.0`)
on, only stable releases.

## Project structure

| File | Purpose |
|---|---|
| `src/main.js` | Main process: glass window, settings, file access, clipboard |
| `src/updater.js` | Automatic updates via GitHub Releases |
| `src/preload.js` | Secure bridge: the only functions the UI is allowed to call |
| `src/core/packs.js` | Scan the folder, validate packs, overlays, details, random pick |
| `src/core/resolution.js` | Detect the resolution (name → sword → blocks) |
| `src/core/zip.js` | Fast zip reader (with yauzl as a fallback) |
| `src/core/colors.js` | `§` codes → colored segments |
| `src/renderer/` | UI: `index.html`, `styles.css` (glass design), `app.js` |
| `tests/` | `npm test` |

Settings & cache are stored in `%APPDATA%\MC Pack Picker\`.
The app only reads your packs – it never changes, moves or deletes anything.

## License

[MIT](LICENSE). Not affiliated with Mojang, Microsoft or Badlion.
