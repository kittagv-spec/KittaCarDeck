# KittaCarDeck Android wrapper (initial engineering scaffold)

This adds an Android WebView shell to the existing React/Vite project. It is a separate `android/` folder and does not modify the existing browser/server implementation.

## Target assumptions
- Android 11 TS7 head unit, ARMv7 32-bit ABI
- Landscape dashboard; immersive fullscreen
- App has both normal launcher and HOME-intent entries (set it as default Home app through Android settings)
- Dashboard HTML/CSS/JS is bundled locally, with no dashboard web server required at runtime

## Build on Windows
Prerequisites: JDK 17+, Android SDK Platform 35/build-tools, Gradle 8.9+ installed and on PATH, Node/npm dependencies installed at the project root.

From PowerShell at the repository root:

```powershell
npm install
.\scripts\build-android.ps1
```

APK: `android\app\build\outputs\apk\debug\app-debug.apk`

## Native bridge exposed to JavaScript
The WebView gets `window.KittaNative`:
- `getPairedBluetoothDevices()` -> JSON array of bonded Classic Bluetooth devices
- `connectObd(address)` -> connect via Bluetooth Classic SPP; emits `obdStatus` browser event
- `sendObdCommand(command)` -> sends ELM command over Classic SPP; emits `obdResponse` browser event
- `connectBleObd(address)` -> connect to a known BLE device address; discovers Nordic UART Service or heuristically locates notify/write characteristics; emits `obdStatus` and `obdResponse` events
- `sendBleObdCommand(command)` -> sends ELM command over BLE GATT; emits `obdResponse` browser event
- `getLastKnownGps()` -> JSON for cached GPS/network location (`latitude`, `longitude`, `speedKmh`, `accuracyMeters`, `timestamp`)

Example integration from dashboard JS:

```js
const devices = JSON.parse(window.KittaNative.getPairedBluetoothDevices());
window.addEventListener('obdStatus', e => console.log(e.detail));
window.KittaNative.connectObd(devices[0].address);
window.KittaNative.sendObdCommand('010D'); // Mode 01 PID 0D: vehicle speed
const gps = JSON.parse(window.KittaNative.getLastKnownGps());
```

## Scope / limitations of this scaffold
- BLE connection currently requires a known device address; BLE discovery/listing is not implemented yet. Generic characteristic selection is heuristic and some BLE ELM327 clones use proprietary profiles, so those adapters may not work without their service UUID details.
- GPS method returns cached location only; it does not yet subscribe to continuous updates.
- Current React UI has not yet been wired to this bridge. Existing demo telemetry remains demo data until explicit UI integration is done.
- APK cannot be built/tested in this Linux runtime because Android SDK/Gradle are not installed here. Use Windows build steps, then install and validate on the TS7 while parked.
- Runtime permissions are requested at launch; behavior on TS7 vendor firmware must be checked on-device.

## Stage 3 — Native GPS integration

The dashboard now detects the Android `KittaNative` bridge and uses native `LocationManager` updates for GPS speed and trip-distance calculation. Browser geolocation remains the fallback for the web preview. The native activity requests location permission and restarts GPS updates after permission is granted.

The native GPS implementation is an initial integration; validate permission prompts, GPS provider availability, accuracy and trip accumulation on the TS7 hardware. Range and average mileage are still sample values; OBD telemetry is not yet wired into dashboard state.
