# ISDT 608PD — BTLE Charge Logger & Telemetry Webapp

A Web Bluetooth (BTLE) web application based on [wilcox101-maker/ISDT-608PD-ESP32-HMI](https://github.com/wilcox101-maker/ISDT-608PD-ESP32-HMI) and the ISDT Air BLE protocol (`0xAF00` / `AF01` / `AF02`) for monitoring, logging, and graphing real-time charge telemetry from the **ISDT 608PD** smart charger.

## Features
- **Direct Web Bluetooth (BTLE) Connection** — No ESP32 bridge required. Connects directly from Chrome, Edge, or Opera (desktop/Android) or Bluefy (iOS) to the ISDT 608PD (`0000af00-0000-1000-8000-00805f9b34fb`, manufacturer ID `0xABBA`).
- **Full ISDT BLE Handshake & Polling**:
  - Persistent 16-byte client bind UUID on `AF02` (`0x18` → `0x19`, including interactive pairing prompt when the charger waits for a button press)
  - Hardware & firmware version query on `AF02` (`0xE0` → `0xE1`)
  - Continuous polling on `AF01` using the hardware-verified ISDT 608PD RealTime frame (`0x12 0xE4` → `0x31 0xE5`), which delivers input voltage/power, work status, chemistry, pack voltage, current, battery level %, elapsed timer, charged mAh, and per-cell voltages + internal resistance in a single response (and never polls `0xE6`, which is Stop Task on the 608PD)
  - Automatic reconnection if the 608PD drops BLE mid-charge
- **608PD-Inspired Live Telemetry Display** — Pack voltage, charge current, output power, USB-C PD/DC input voltage/current/efficiency, charged capacity (mAh / Ah), energy (Wh), SoC %, elapsed time, battery chemistry, cell count, error codes, and per-cell voltage + IR balance bars with ΔV (mV) spread.
- **Real-Time Graphing (Chart.js)** — Toggleable Pack V, Current A, Power W, Input V, mAh, and SoC % charge curves, plus a dedicated Per-Cell Voltage Convergence / Cell Delta (mV) & Pack IR (mΩ) chart with `1m / 5m / 15m / 1h / All` time windows.
- **Persistent Charge Logging & Export** — Auto-saves sessions to IndexedDB so long charge logs survive reloads. Inspect past sessions in the graphs, export to **CSV** or **JSON**, and import saved JSON sessions.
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
