# ISDT 608PD — BTLE Charge Logger & Telemetry Webapp

A Web Bluetooth (BTLE) web application inspired by [wilcox101-maker/ISDT-608PD-ESP32-HMI](https://github.com/wilcox101-maker/ISDT-608PD-ESP32-HMI) and implementing the ISDT Air BLE protocol (`0xAF00` / `AF01` / `AF02`) for monitoring, logging, and graphing real-time charge telemetry from the **ISDT 608PD** smart charger.

## Features
- **Direct Web Bluetooth (BTLE) Connection** — No ESP32 bridge required. Connects directly from Chrome, Edge, or Opera (desktop/Android) or Bluefy (iOS) to the ISDT 608PD (`0000af00-0000-1000-8000-00805f9b34fb`, manufacturer ID `0xABBA`).
- **Full ISDT BLE Handshake & Polling**:
  - Persistent 16-byte client bind UUID on `AF02` (`0x18` → `0x19`, including interactive pairing prompt when the charger waits for a button press)
  - Hardware & firmware version query on `AF02` (`0xE0` → `0xE1`)
  - Continuous polling on `AF01` using the hardware-verified ISDT 608PD RealTime frame (`0x12 0xE4` → `0x31 0xE5`), which delivers input voltage/power, work status, chemistry, pack voltage, current, battery level %, elapsed timer, charged mAh, and per-cell voltages + internal resistance in a single response (and never polls `0xE6`, which is Stop Task on the 608PD)
  - Automatic reconnection if the 608PD drops BLE mid-charge
- **608PD-Inspired Live Telemetry Display** — Pack voltage, charge current, output power, USB-C PD/DC input voltage/current/efficiency, charged capacity (mAh / Ah), energy (Wh), SoC %, elapsed time, battery chemistry, cell count, error codes, and per-cell voltage + IR balance bars with ΔV (mV) spread.
- **Real-Time Graphing (Chart.js)** — Toggleable Pack V, Current A, Power W, Input V, mAh, and SoC % charge curves, plus a dedicated Per-Cell Voltage Convergence / Cell Delta (mV) & Pack IR (mΩ) chart with `1m / 5m / 15m / 1h / All` time windows.
- **Persistent Charge Logging & Export** — Auto-saves sessions to IndexedDB so long charge logs survive reloads. Automatically starts a new session whenever Charging or Discharging begins (or transitions between states) and stops/saves on Charge/Discharge Done — plus a manual **Record / Stop Rec** control to log any state whenever you want. Inspect past sessions in the graphs, export to **CSV** or **JSON**, and import saved JSON sessions.
- **Battery Pack Profiles & Health History** — Save named battery packs with permanent numeric IDs (`#1`, `#2`, …), auto-suggest matching packs when a cell count (e.g. `2S`, `6S`) is detected on the balance lead, filter saved sessions by pack, and track pack IR / cell ΔV / cycle counts over time.
- **Screen Wake Lock (Mobile / Android)** — Automatically keeps the screen awake while connected so Android devices don't sleep and drop Web Bluetooth mid-charge (configurable in Settings).
- **BLE Opcode Log & Diagnostics** — Live TX/RX frame inspector with raw hex payloads, JSONL capture export, and experimental control opcode sender.
- **Built-In Demo Mode** — Simulates a full 6S 1500mAh LiPo CC→CV charge cycle (at `1×`, `10×`, or `60×` speed) through the exact binary protocol parsers so you can test logging and graphing without a charger attached.

## Quick Start

```bash
npm install
npm run dev
```

Open `http://localhost:5173` in **Google Chrome** or **Microsoft Edge** (Web Bluetooth requires `localhost` or `HTTPS`).

## Production Build & Tests

```bash
npm test
npm run build
```

## Acknowledgements

### References & Protocol
- **[wilcox101-maker/ISDT-608PD-ESP32-HMI](https://github.com/wilcox101-maker/ISDT-608PD-ESP32-HMI)** — Reference ESP32 HMI project that inspired the 608PD-style telemetry display and BLE workflow.
- **ISDT 608PD & ISDT Link (`com.isdt.isdlink`) BLE Protocol** — GATT service `0xAF00` (`AF01` / `AF02`), company ID `0xABBA`, bind handshake, and `0xE4` → `0xE5` real-time telemetry frame structure verified against ISDT 608PD hardware. *ISDT is a trademark of Shenzhen ISD Technology Co., Ltd.; this project is an independent, unofficial community tool.*
- **[W3C Web Bluetooth API](https://webbluetoothcg.github.io/web-bluetooth/)** & **[IndexedDB API](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API)** — Browser standards enabling direct BLE GATT communication and persistent offline session storage.

### Open-Source Libraries & Tooling
- **[React](https://react.dev/)** & **React DOM** *(MIT)* — Declarative UI framework
- **[Chart.js](https://www.chartjs.org/)** *(MIT)* — Real-time interactive charge curve, cell balance, and internal resistance charts
- **[Lucide](https://lucide.dev/)** (`lucide-react`, *ISC*) — Iconography
- **[TypeScript](https://www.typescriptlang.org/)** *(Apache-2.0)* — Static type safety
- **[Vite](https://vite.dev/)** & **[@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react)** *(MIT)* — Development server and production bundler
- **[vite-plugin-pwa](https://vite-pwa-org.netlify.app/)** & **[Workbox](https://developer.chrome.com/docs/workbox)** *(MIT)* — Offline-capable Progressive Web App and service worker caching
- **[Vitest](https://vitest.dev/)** *(MIT)* — Unit testing for binary protocol parsers
- **[@types/web-bluetooth](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/web-bluetooth)** *(MIT)* — TypeScript type definitions for the Web Bluetooth API

### Typography
- **[Inter](https://rsms.me/inter/)** by Rasmus Andersson *(SIL OFL 1.1)* — UI sans-serif typeface
- **[JetBrains Mono](https://www.jetbrains.com/lp/mono/)** by JetBrains *(SIL OFL 1.1)* — Tabular monospace typeface for live telemetry and hex frames

## License

Copyright (c) 2026 Alex Gee. Released under the [MIT License](LICENSE).

