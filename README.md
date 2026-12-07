# BaudTide

A Linux desktop workbench for ESP32, Arduino, and other serial devices. Monitor output, plot telemetry, and compare bench runs locally.

[Linux x86_64 downloads (AppImage, DEB, RPM)](https://github.com/basilk15/baudtide/releases/latest) · [MIT license](LICENSE)

[![BaudTide demo showing a brownout search, highlighted serial context, and a telemetry plot](docs/baudtide-demo.webp)](docs/baudtide-demo.mp4?raw=true)

Find a brownout in a sample capture, inspect the surrounding output, and plot the run. [Download the 60 fps MP4](docs/baudtide-demo.mp4?raw=true)

- **Terminal** with split sessions, text and hex commands, reusable sequences, and saved bench setups.
- **Visualize** live or replayed telemetry with decoders, event markers, alerts, and baseline comparisons.
- **Saved logs** with full-capture search, match inspection, tags, and portable bundles. Try **Saved logs → Examples** without hardware.

Captures stay local. LAN sharing is opt-in and read-only by default.

## Develop

Requires Node.js 22.13+, Rust with `rustfmt` and `clippy`, and `libudev-dev` on Debian or Ubuntu.

```bash
git clone https://github.com/basilk15/baudtide.git
cd baudtide
npm ci
npm run electron
```

Run `npm run check` and `npm test`. On Debian or Ubuntu, serial access may require joining `dialout` and signing in again.

[Repository guide](docs/repository.md) · [Design system](docs/design.md) · [Release notes](RELEASE_NOTES.md)
