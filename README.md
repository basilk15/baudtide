<h1 align="center">
  <img src="src/assets/signaldeck-mark.png" width="48" align="absmiddle" alt="" />
  BaudTide
</h1>

<p align="center">
  <strong>Turn serial output into live charts and compare firmware runs.</strong><br />
  An open-source Linux serial monitor for ESP32, Arduino, and other serial devices.
</p>

<p align="center">
  <a href="https://github.com/basilk15/baudtide/releases/latest"><strong>Download for Linux x86-64</strong></a>
  · <a href="docs/guide.md">User guide</a>
</p>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/motor-light.png" />
  <img src="docs/images/motor-dark.png" alt="BaudTide plotting one minute of simulated motor data. Current spikes as speed rises, while temperature climbs gradually." />
</picture>

<p align="center">
  <em>Simulated motor test · Current spikes at 7 seconds, well before speed levels off.</em>
</p>

**Try it without hardware.** In **Saved logs → Examples**, choose **Motor speed step**. Select **Import example**, then **Open imported capture**.

## Debug a firmware change

- **Monitor multiple boards** in split terminals. Send text or hex commands and keep raw logs locally.
- **Trace a spike** back to the serial lines around it. Plot JSON, key/value, CSV, or TSV data live or in replay.
- **Compare two runs** by aligning them at the same event. Check measurements against limits and share a Markdown report.

[Release notes](RELEASE_NOTES.md) · [Build from source](docs/repository.md#build-from-source) · [Design system](docs/design.md) · [MIT license](LICENSE)
