# ISDT 608PD Webapp

A free, offline-capable web app for monitoring, logging, and graphing live charge and discharge sessions from your **ISDT 608PD** smart charger directly over Web Bluetooth — no extra hardware, ESP32 bridge, or app store download required.

## 👉 **[Launch the App](https://bostwickenator.github.io/ISDT-608PD-Webapp/)** 👈

![ISDT 608PD Webapp — Live Telemetry, Cell Balance & Charge Curve](docs/images/screenshot.png)

### Using the App
1. Open **[https://bostwickenator.github.io/ISDT-608PD-Webapp/](https://bostwickenator.github.io/ISDT-608PD-Webapp/)** in a Web Bluetooth–compatible browser (**Google Chrome**, **Microsoft Edge**, or **Opera** on desktop or Android, or **Bluefy** on iOS).
2. Power on your **ISDT 608PD** and click **Connect 608PD**. On first connection, press any button on the charger when prompted to confirm pairing.
3. Plug in a battery and start charging or discharging — the app automatically logs your session, graphs pack & per-cell telemetry in real time, estimates completion time, and saves history locally in your browser (even offline).
4. Optional but recommended: click **Install App** (or *Add to Home Screen* on mobile) to install it as a standalone offline app.

---

## Features
- **Direct Web Bluetooth (BTLE) Connection** — Connects directly from your browser to the ISDT 608PD (`0000af00-0000-1000-8000-00805f9b34fb`, manufacturer ID `0xABBA`) with automatic reconnection if the charger drops BLE mid-charge.
- **608PD-Inspired Live Telemetry Display** — Pack voltage, signed charge/discharge current (`-` indicator during discharging), output power, USB-C PD/DC input voltage/current/efficiency, charged/discharged capacity (`mAh` / `Ah`), estimated energy (`Wh`), SoC %, task timer, battery chemistry, cell count, fault codes, and per-cell voltage + IR balance bars with `ΔV` (`mV`) spread.
- **Anti-Aliased Real-Time Graphing & Completion ETA (Chart.js)**:
  - Toggleable Pack V, Current A, Power W, Input V, mAh, and SoC % charge curves plus Per-Cell Voltage Convergence and Cell Delta (`mV`) / Pack IR (`mΩ`) charts
  - Stationary aligned time-bucket aggregation prevents temporal shimmer/aliasing over long charge durations
  - C-rate-aware CC → CV completion time estimator (using your pack's rated capacity or auto-inferred from observed `SoC %` / `mAh`) with a steady projected **`Est.`** X-axis scale (`1m / 5m / 15m / 1h / All / Est.`)
- **Persistent Charge Logging, Replay & Export** — Auto-saves sessions to IndexedDB so long charge logs survive reloads. Automatically starts a new session whenever Charging or Discharging begins and stops/saves on completion — plus manual **Record / Stop Rec** controls. Includes a **Saved-Session Replay** player (`1×–120×` speed + scrubber), **CSV / JSON** export, and JSON import.
- **Battery Pack Profiles & Health History** — Save named battery packs with permanent numeric IDs (`#1`, `#2`, …) and rated `mAh`, auto-suggest matching packs when a cell count (e.g. `4S`, `6S`) is detected on the balance lead, assign or unassign traces anytime, filter saved sessions by pack, and track pack IR / cell `ΔV` / cycle counts over time.
- **Installable Offline PWA & Mobile Reflow** — Packaged with a Web App Manifest, custom ISDT 608PD icons, Workbox offline precaching, responsive mobile layout, and **Screen Wake Lock** so Android devices don't sleep and drop Web Bluetooth mid-charge.
- **BLE Opcode Log & Diagnostics** — Live TX/RX frame inspector with raw hex payloads, JSONL capture export, and verified 608PD AF01 commands (`0x9E` Settings, `0xEC` Presets, `0xE6` Stop Task).
- **Built-In Demo Mode** — Simulates a full 6S 1500mAh LiPo CC→CV charge cycle (`1×`, `10×`, `60×`) through the exact binary protocol parsers so you can test logging, graphing, and ETA without a charger attached.

---

## Developer Guide

### Protocol Summary (ISDT 608PD)
- **Service UUID:** `0000af00-0000-1000-8000-00805f9b34fb` (manufacturer ID `0xABBA`)
- **`AF02` (Control):** Persistent 16-byte client bind UUID (`0x18` → `0x19`) and hardware/firmware info query (`0xE0` → `0xE1`)
- **`AF01` (Data):** Single-frame real-time polling (`0x12 0xE4` → `0x31 0xE5`) delivering input voltage/power, work status, chemistry, pack voltage, current, battery level %, elapsed timer, charged mAh, and per-cell voltages + internal resistance in one response (`0xE6` is Stop Task on the 608PD and is never polled)

### Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:5173` in **Google Chrome** or **Microsoft Edge** (Web Bluetooth requires `localhost` or `HTTPS`).

### Production Build & Tests

```bash
npm test
npm run build
```

### Deployment (GitHub Pages)

This repository includes [.github/workflows/deploy.yml](.github/workflows/deploy.yml), which automatically runs `npm test`, builds the portable relative-path PWA bundle (`dist/`), and publishes it to **GitHub Pages** on every push to `main`:

1. Push this repository to GitHub.
2. In your GitHub repository, open **Settings → Pages**.
3. Under **Build and deployment → Source**, select **GitHub Actions**.
4. Push to `main` (or trigger the workflow manually from the **Actions** tab) to publish over HTTPS.

## Acknowledgements

### References & Protocol
- **[wilcox101-maker/ISDT-608PD-ESP32-HMI](https://github.com/wilcox101-maker/ISDT-608PD-ESP32-HMI)** — Reference ESP32 HMI project that inspired the 608PD-style telemetry display and BLE workflow.
- **[isdt-link](https://gitea.augustin64.fr/claude/isdt-link)** — Rust BLE library reverse-engineered from `com.isdt.isdlink` that documented and hardware-verified the ISDT 608PD `0x31 0xE5` real-time packet layout and AF01 command set.
- **ISDT 608PD & ISDT Link (`com.isdt.isdlink`) BLE Protocol** — GATT service `0xAF00` (`AF01` / `AF02`), company ID `0xABBA`, bind handshake, and `0xE4` → `0xE5` real-time telemetry frame structure. *ISDT is a trademark of Shenzhen ISD Technology Co., Ltd.; this project is an independent, unofficial community tool.*
- **[W3C Web Bluetooth API](https://webbluetoothcg.github.io/web-bluetooth/)** & **[IndexedDB API](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API)** — Browser standards enabling direct BLE GATT communication and persistent offline session storage.

### Open-Source Libraries & Tooling
- **[React](https://react.dev/)** & **React DOM** *(MIT)* — Declarative UI framework
- **[Chart.js](https://www.chartjs.org/)** *(MIT)* — Real-time interactive charge curve, cell balance, and internal resistance charts
- **[Lucide](https://lucide.dev/)** (`lucide-react`, *ISC*) — Iconography
- **[TypeScript](https://www.typescriptlang.org/)** *(Apache-2.0)* — Static type safety
- **[Vite](https://vite.dev/)** & **[@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react)** *(MIT)* — Development server and production bundler
- **[vite-plugin-pwa](https://vite-pwa-org.netlify.app/)** & **[Workbox](https://developer.chrome.com/docs/workbox)** *(MIT)* — Offline-capable Progressive Web App and service worker caching
- **[Vitest](https://vitest.dev/)** *(MIT)* — Unit testing for protocol parsers, recording state machine, and ETA math
- **[@types/web-bluetooth](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/web-bluetooth)** *(MIT)* — TypeScript type definitions for the Web Bluetooth API

### Typography
- **[Inter](https://rsms.me/inter/)** by Rasmus Andersson *(SIL OFL 1.1)* — UI sans-serif typeface
- **[JetBrains Mono](https://www.jetbrains.com/lp/mono/)** by JetBrains *(SIL OFL 1.1)* — Tabular monospace typeface for live telemetry and hex frames

## License

Copyright (c) 2026 Alex Gee. Released under the [MIT License](LICENSE).
