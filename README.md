<p align="center">
  <img src="src/assets/signaldeck-mark.png" width="160" alt="BaudTide logo" />
</p>

<h1 align="center">BaudTide</h1>

<p align="center">
  Serial monitoring and telemetry analysis for embedded development.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-Linux-1f6f61?style=flat-square" alt="Linux" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1f6f61?style=flat-square" alt="MIT license" /></a>
</p>

BaudTide is an open-source Linux desktop app for monitoring ESP32, Arduino, and other serial devices. Capture serial output, visualize telemetry, and compare bench experiments locally.

## Features

- **Serial monitoring:** port discovery, multiple sessions, tabbed or split terminals, text/hex commands, presets, and repeat sending.
- **Command sequences:** reusable steps with response checks, timeouts, delays, and capture-linked results. Use **Export JSON** to share a saved sequence and **Import sequence** to review and save it on another bench.
- **Telemetry:** JSON, key/value, CSV, and TSV parsing; custom decoder profiles; overlay or separate charts; time windows and recorded replay.
- **Capture library:** searchable raw logs, favorites, tags, experiment titles and notes, saved filter views, and CSV inventories.
- **Analysis:** timestamped markers, surrounding serial context, baseline/candidate comparisons, event alignment, interval statistics, acceptance checks, and saved results.
- **Alerts:** signal boundaries, sustained conditions, recovery margins, text-match rules, cooldowns, persistent event history, and optional desktop notifications.
- **Export and exchange:** selected telemetry as CSV/JSON, comparison summaries as CSV, and portable capture bundles with receive timing, event notes, and an optional decoder.
- **Saved setups:** restore device settings, terminal layouts, decoders, and analyses; reconnect identified USB devices across port-name changes.
- **LAN sharing:** QR pairing for phone access; read-only by default, with opt-in remote control.
- **Appearance:** Dark, Light, and Sage themes.

Try sample recordings without hardware: **Saved logs → Examples**.

## Finding text in a saved log

In **Saved logs**, turn on **Search complete captures** to look through entire files. When a search finds text in a capture, **Preview** opens on the page containing the first hit.

Captures over 1 MB open one page at a time. Use the arrows or enter a page number and press **Enter**. Adjacent pages overlap slightly so a search term crossing a boundary stays readable. **Copy page** includes that overlap. Use **Save copy** in the library for the complete raw file.

Use **Ctrl+F** or **⌘F** to find text on the current page. Press **Enter** for the next match or **Shift+Enter** for the previous one. Line numbers and match counts refer to this page. Search counts overlapping matches and ignores ASCII case unless **Match case** is on. **Esc** returns to the library with its filters intact.

## Inspecting a live session

- In **Command presets**, choose a saved command and select **Edit preset** to rename it. To replace the command, change the draft in the terminal, review the two versions, then select **Use current draft** and **Save changes**. Editing works with all 24 slots filled. It sends nothing to the device and leaves previously saved bench setups unchanged.
- **History** searches up to 50 recent commands in the current session and mode. Load a result to edit it. Text uses the current line ending. Only an explicit send, repeat or sequence writes to the device.
- **Preview bytes** shows the byte count and hexadecimal data for the current draft. Text includes UTF-8 encoding and the selected ending. Hex mode adds no ending.
- **Limit sends** sets a total from 1 to 10,000, including the first immediate write. Leave it unchecked for continuous repeats. Stop cancels future writes.
- In **Live filters**, choose how many lines to show on each side of a match. Overlapping ranges appear once. The match count excludes surrounding lines.
- Use the camera button to freeze a **Display snapshot** of the current filtered or paused display, up to 500 rows. Review the text, choose whether to include timestamps, then copy it or save a TXT file. Snapshots can include sent commands and system messages. The original raw capture continues independently.

## Download

Linux x86_64: **[AppImage, DEB, and RPM](https://github.com/basilk15/baudtide/releases/latest)**.

On Ubuntu/Debian, serial access may require membership in `dialout` and a new login.

## Data and sharing

Captures stay local. LAN sharing is opt-in. Review serial output and notes before sharing; exports are not automatically redacted.

Tags, favorites, experiment notebooks, and library views stay in the local installation and are excluded from portable bundles. Bundles include capture-event notes; replay timing is approximate when recorded timing is incomplete.

## Development

Requires **Node.js 22.13+**, **Rust** with `rustfmt` and `clippy`, and **`libudev-dev`** on Ubuntu/Debian.

```bash
git clone https://github.com/basilk15/baudtide.git
cd baudtide
npm ci
npm run electron
```

The launcher builds the Rust backend and starts Electron. `npm run dev` provides a browser preview without serial access. Build and upload firmware separately.

| Command | Purpose |
| --- | --- |
| `npm run check` | Formatting, linting, type checking, production build |
| `npm test` | Frontend, Electron-service, and Rust tests |
| `npm run audit:prod` | Production dependency audit |
| `npm run simulate:serial` | Serial simulator; connect to its printed PTY at 115200 baud |
| `npm run desktop:dist -- --publish never` | Build Linux packages in `release/` |

[Repository guide](docs/repository.md) · [Design system](docs/design.md) · [Release notes](RELEASE_NOTES.md)

### Sharing a comparison

Choose **Create report** after comparing captures, or from a saved result, to preview and copy a Markdown report. Reports include measurements, alignment, acceptance checks, and evidence caveats. Local capture paths are excluded unless explicitly enabled. Review names and notes before sharing; creating a report does not upload data.

Built with **Electron, React, TypeScript, and Rust**. Licensed under [MIT](LICENSE).
