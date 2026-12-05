<p align="center">
  <img src="build/icon.png" width="128" alt="MC Pack Picker Logo">
</p>

<h1 align="center">MC Pack Picker</h1>

<p align="center">
  Würfelt ein <b>zufälliges Minecraft-Resourcepack</b> aus deinem Ordner – im Liquid-Glass-Design.<br>
  Gemacht für PvP-Spieler mit zu vielen Packs. 🎲
</p>

<p align="center">
  <a href="https://github.com/CeliacCompass/mc-pack-picker/releases"><b>⬇ Download (Windows)</b></a>
</p>

> [!NOTE]
> **Beta:** Die App funktioniert, ist aber noch jung. Fehler oder Ideen gerne als
> [Issue](https://github.com/CeliacCompass/mc-pack-picker/issues) melden.

![Screenshot](docs/screenshot.png)

## Was sie macht

Dein `resourcepacks`-Ordner ist die "Datenbank" – kein Import, keine Kopien.
Neues Pack rein → `F5` → es ist dabei. Funktioniert mit jedem Client, der den normalen
Minecraft-Ordner nutzt (`%APPDATA%\.minecraft\resourcepacks`), z.B. **Badlion Client 1.8.9**.

1. **Würfeln** – Button oder `Leertaste`
2. Auf das **Namensfeld** klicken → Name ist kopiert (oder `Strg`+`C`)
3. Im Client im Resourcepack-Menü in die Suche klicken → `Strg`+`V`

## Funktionen

- 🎲 **Zufall ohne Wiederholung** – die letzten ~20 Packs werden nicht direkt nochmal gewählt
- 🎨 **Farbige Namen wie im Spiel** – `§`-Farbcodes, fett, kursiv, animiertes `§k` + `pack.png`-Icon
- 📐 **Auflösungs-Filter** – z.B. nur 16x und 32x würfeln. Erkannt über den Namen („[32x]“),
  sonst über die echte Pixelbreite des Schwerts im Pack (bei PvP-Packs meint die Angabe fast
  immer das Schwert), sonst über Block-Texturen
- 🧩 **Overlays standardmässig ausgeblendet** – Wolle-, Schwert-, Himmel- und Sound-Packs werden
  erkannt („Overlay“ im Namen oder weniger als 30 Texturen) und nicht gewürfelt. Abschaltbar.
- 📁 **Unterordner** zählen mit; gleiche Packs in mehreren Ordnern nur einmal
- 🔎 **Suche** über alle Packs (`Strg`+`F`), Kopier-Button pro Zeile
- ⚠️ **Kaputte Einträge** (`.rar`, Zip mit verschachteltem Ordner …) werden erkannt und erklärt
- ⚡ **Schnell** – eigener Zip-Leser liest nur das Inhaltsverzeichnis: 500+ Packs in ~1 s, danach Cache

## Installieren

Unter [Releases](https://github.com/CeliacCompass/mc-pack-picker/releases) gibt es zwei Varianten:

| Datei | Wofür |
|---|---|
| `MC-Pack-Picker-Setup-….exe` | **Empfohlen.** Installer mit Startmenü- & Desktop-Verknüpfung. **Aktualisiert sich automatisch** – neue Versionen werden im Hintergrund geladen und beim Neustart installiert |
| `MC-Pack-Picker-Portable-….exe` | Ohne Installation starten. Kann sich nicht selbst ersetzen – zeigt nur einen Hinweis, wenn es eine neue Version gibt |

> [!WARNING]
> Die EXEs sind **nicht signiert**. Windows SmartScreen warnt deshalb beim ersten Start:
> „Weitere Informationen“ → „Trotzdem ausführen“. Wer dem nicht traut, kann die App
> auch aus dem Quellcode starten (siehe unten).

Nur Windows 10/11 (64 Bit). Der Glas-Effekt braucht Windows 11.

## Aus dem Quellcode

Benötigt [Node.js](https://nodejs.org) 20+.

```powershell
git clone https://github.com/CeliacCompass/mc-pack-picker.git
cd mc-pack-picker
npm install
npm start        # App starten
npm test         # Tests
npm run icons    # Logo neu rendern aus build/icon.svg
npm run dist     # EXEs bauen -> dist/
```

## Neue Version veröffentlichen

Installierte Apps holen sich neue Releases automatisch (beim Start und alle 4 Stunden).
Dafür müssen beim Release **Setup-EXE, `.blockmap` und `latest.yml`** hochgeladen werden:

```powershell
npm version 1.1.0-beta.2 --no-git-tag-version   # Versionsnummer erhöhen
npm test
npm run dist                                      # baut dist/ inkl. latest.yml
git commit -am "Version 1.1.0-beta.2"; git push
gh release create v1.1.0-beta.2 --prerelease --title "v1.1.0-beta.2" --notes "Was ist neu …" `
  dist/MC-Pack-Picker-Setup-1.1.0-beta.2.exe dist/MC-Pack-Picker-Setup-1.1.0-beta.2.exe.blockmap `
  dist/latest.yml dist/MC-Pack-Picker-Portable-1.1.0-beta.2.exe
```

Beta-Versionen (`-beta.N`) bekommen auch Beta-Updates; ab einer stabilen Version (z.B. `1.2.0`)
nur noch stabile Releases.

## Aufbau

| Datei | Aufgabe |
|---|---|
| `src/main.js` | Hauptprozess: Glas-Fenster, Einstellungen, Dateizugriff, Zwischenablage |
| `src/updater.js` | Automatische Updates über GitHub Releases |
| `src/preload.js` | Sichere Brücke: einzige Funktionen, die die Oberfläche aufrufen darf |
| `src/core/packs.js` | Ordner scannen, Packs prüfen, Overlays, Details, Zufallsauswahl |
| `src/core/resolution.js` | Auflösung erkennen (Name → Schwert → Blöcke) |
| `src/core/zip.js` | Schneller Zip-Leser (mit yauzl als Rückfall) |
| `src/core/colors.js` | `§`-Codes → farbige Segmente |
| `src/renderer/` | Oberfläche: `index.html`, `styles.css` (Glas-Design), `app.js` |
| `tests/` | `npm test` |

Einstellungen & Cache liegen in `%APPDATA%\MC Pack Picker\`.
Die App liest deine Packs nur – sie verändert, verschiebt oder löscht nichts.

## Lizenz

[MIT](LICENSE). Nicht offiziell mit Mojang, Microsoft oder Badlion verbunden.
