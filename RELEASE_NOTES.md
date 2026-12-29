# BaudTide v0.6.0

BaudTide 0.6.0 adds tools for checking serial commands before sending them, finding the lines around a fault, and comparing recorded test runs. The Linux packages are smaller, and the app loads less code at startup.

## Live terminal

- **Search command history** within the current session and mode. Load a previous command for editing without transmitting it.
- **Preview outgoing bytes** in hexadecimal, including UTF-8 encoding and the selected text line ending. Hex mode sends the exact bytes entered.
- **Limit repeat sending** to 1–10,000 writes, including the first send. Leave the limit off for continuous repeats.
- **Show context around matches** with up to ten lines on each side. Overlapping ranges appear once.
- **Save a display snapshot** of up to 500 displayed rows. Copy it or download a TXT file with optional timestamps while raw recording continues. Review snapshots for sensitive output and sent commands before sharing.
- Create, duplicate, delete and exchange command sequences as JSON. Steps support response checks, timeouts and delays. Runs stop on errors, disconnect or hiding the terminal, and results stay with the capture.

## Saved logs and sharing

- Try the temperature and motor examples from **Saved logs → Examples** without connecting hardware.
- Organize captures with favorites, tags, experiment titles and notes. Save named filter views, search notebooks and export filtered inventories to CSV.
- Exchange portable capture bundles with raw output, available receive timing, event notes and an optional decoder. Retry interrupted metadata imports. Favorites, tags, notebooks and saved views stay local.

## Telemetry and comparisons

- Mark events on charts, inspect watch breaches and copy the surrounding serial output. Event inspection identifies approximate timing on older captures.
- Set per-device text rules with case sensitivity, cooldowns and optional desktop alerts. Watches continue across renderer reloads.
- Zoom charts with the mouse wheel and double-click to reset. Compare baseline and candidate runs from the library, align them by event and inspect interval statistics in the original units.
- Reuse acceptance checks and save historical results. Export CSV summaries or copy Markdown reports. Local paths are excluded from reports by default, and uncertain capture evidence is flagged as inconclusive.

## Performance and reliability

- Linux packages omit duplicate copies of bundled dependencies. Visualize, Saved logs, Mobile share, Preferences and Help load on demand.
- Reduce rendering work during sustained serial traffic and improve large-log searches, previews and bundle exports.
- Preserve capture warnings after a terminal closes and cancel pending repeats as soon as disconnection starts.
- Improve keyboard navigation, contrast and layout across Dark, Light and Sage.

## Linux downloads

Choose the **AppImage** for a portable build, **DEB** for Debian or Ubuntu, or **RPM** for RPM-based distributions. All three builds target x86-64.

[Full changelog since v0.5.0](https://github.com/basilk15/baudtide/compare/v0.5.0...v0.6.0)

# BaudTide v0.5.0

Changes since v0.4.0.

## Added

- Full-capture analysis and replay with recorded receive timing, selectable ranges, elapsed/clock alignment, playback speeds, and custom chart windows.
- Saved analysis workspaces that retain signal selections, decoders, watches, capture ranges, and chart settings.
- Reusable decoder profiles for delimiter-separated numeric columns, signal names, units, and optional line prefixes.
- Live signal watches with above/below/range boundaries, sustained conditions, recovery margins, and stale-reading status.
- Persistent breach history with device and capture context, exportable to CSV or JSON while watches continue running.
- Bench setup restoration for connections, serial framing, display settings, decoders, terminal layouts, command presets, and linked analyses.
- Saved text/hex command presets and repeat sending with an explicit Stop control and no automatic restart after restoration.
- Mobile telemetry charts with signal selection, latest readings, pause/resume, and raw output on the same shared page.
- A Sage theme alongside Dark and Light, plus refreshed terminal, home, saved-log, and mobile-sharing interfaces.

## Improved

- Faster terminal rendering, chart resizing, and screen switching; hidden windows suspend display work while capture and watches continue.
- Safer USB reconnects across port-name changes, with explicit review for ambiguous identities and adapters without serial numbers.
- Port rescans preserve manual paths and selections, and ignore results from closed dialogs or superseded scans.
- Capture-storage warnings at 80% and 95%, with explicit reconnection after resolving the storage limit.
- Complete selected telemetry exports stream to CSV or JSON, support cancellation, and protect captures and existing destination files from interrupted exports.
- More reliable capture loading and linked-analysis restoration, with reader cleanup across renderer reloads and crashes.

[Full changelog](https://github.com/basilk15/baudtide/compare/v0.4.0...v0.5.0)
