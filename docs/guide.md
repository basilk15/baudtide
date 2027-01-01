# BaudTide user guide

## Try a recording

Open **Saved logs → Examples** and choose a recording. Select **Import example** to create a local copy, then **Open imported capture** to see it in **Visualize**.

- **Motor speed step** uses the included **Motor columns** decoder. Compare speed and current at 30 seconds.
- **Temperature spike** contains JSON data. Inspect the note at 30 seconds and compare the temperature spike with the steady voltage.

## Connect a board

[Download BaudTide for Linux x86-64](https://github.com/basilk15/baudtide/releases/latest). Choose the portable AppImage, DEB for Debian or Ubuntu, or RPM for RPM-based distributions. On Debian and Ubuntu, serial access may require joining the `dialout` group and logging in again.

Build and upload firmware separately. Select the serial port and match the baud rate to your firmware. Use tabs or split terminals to monitor multiple boards. Save a bench setup to restore device settings, layouts, decoders, and analyses. BaudTide can recognize identified USB devices even if their port names change.

## Inspect a live session

- In **Command presets**, choose a saved command and select **Edit preset** to rename it. To replace the command, change the draft in the terminal, review the two versions, then select **Use current draft** and **Save changes**. Editing works with all 24 slots filled. It sends nothing to the device and leaves previously saved bench setups unchanged.
- **History** searches up to 50 recent commands in the current session and mode. Load a result to edit it. Text uses the current line ending. Only an explicit send, repeat or sequence writes to the device.
- **Preview bytes** shows the byte count and hexadecimal data for the current draft. Text includes UTF-8 encoding and the selected ending. Hex mode adds no ending.
- **Limit sends** sets a total from 1 to 10,000, including the first immediate write. Leave it unchecked for continuous repeats. Stop cancels future writes.
- In **Live filters**, choose how many lines to show on each side of a match. Overlapping ranges appear once. The match count excludes surrounding lines.
- Use the camera button to freeze a **Display snapshot** of the current filtered or paused display, up to 500 rows. Review the text, choose whether to include timestamps, then copy it or save a TXT file. Snapshots can include sent commands and system messages. The original raw capture continues independently.

For a repeatable test, create a **Command sequence** with response checks, timeouts, and delays. Results stay with the capture. Choose **Export JSON** to share a saved sequence and **Import sequence** to review and save it on another bench.

### Share command presets

In **Live terminal → Command presets**, choose **Export presets**, select the commands to share, then choose **Download JSON**. Check the payloads for sensitive data first. The file contains names, commands, modes, and line endings. Device details stay local.

On the receiving board's terminal, choose **Import presets**. Review the commands and select **Add selected**. Matching presets are skipped. If two commands share a name, you can keep both and rename one afterward. Importing leaves the current draft, existing presets, and saved bench setups unchanged. It sends nothing to the board.

## Plot signals and compare runs

In **Visualize**, plot JSON, key/value, CSV, or TSV data. Choose a custom decoder for other formats. Overlay signals to compare their timing or separate them to see individual scales. Scroll to zoom and double-click to reset.

Use **Watch signals** to flag values outside a range. Set a minimum duration or a recovery margin to avoid repeated alerts near a threshold. Text rules can also flag messages in the terminal. Desktop notifications are optional.

Replay a saved capture and inspect the serial lines around a marker or alert. To compare two runs, select a baseline and a candidate, align them at a shared event, then check the same interval in both. Save the results with your acceptance checks. Export selected telemetry as CSV or JSON and comparison summaries as CSV.

### Sharing a comparison

Choose **Create report** after comparing captures, or from a saved result, to preview and copy a Markdown report. Reports include measurements, alignment, acceptance checks, and evidence caveats. Local capture paths are excluded unless explicitly enabled. Review names and notes before sharing. Creating a report does not upload data.

## Find text in a saved log

Organize captures with favorites, tags, experiment titles, and notes. Save frequently used filters as named views or export a filtered inventory as CSV.

In **Saved logs**, turn on **Search complete captures** to look through entire files. When a search finds text in a capture, **Preview** opens on the page containing the first hit.

Captures over 1 MB open one page at a time. Use the arrows or enter a page number and press **Enter**. Adjacent pages overlap slightly so a search term crossing a boundary stays readable. **Copy page** includes that overlap. Use **Save copy** in the library for the complete raw file.

Use **Ctrl+F** or **⌘F** to find text on the current page. Press **Enter** for the next match or **Shift+Enter** for the previous one. Line numbers and match counts refer to this page. Search counts overlapping matches and ignores ASCII case unless **Match case** is on. **Esc** returns to the library with its filters intact.

## Data and sharing

Captures stay local. To monitor a session on your phone, enable LAN sharing and pair with the QR code. Access is read-only unless you enable remote control.

Portable bundles include raw output, available receive timing, capture-event notes, and an optional decoder. Tags, favorites, experiment notebooks, and library views stay on your computer. Replay timing is approximate when recorded timing is incomplete.

**Review serial output and notes before sharing.** BaudTide does not automatically redact exports.
