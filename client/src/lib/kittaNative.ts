// Bridge between the Android WebView (`KittaNative` in MainActivity.java) and the dashboard.
//
// Native contract (verified in MainActivity.java):
// - Methods are exposed with addJavascriptInterface(..., "KittaNative").
// - Events are sent with:
//     window.dispatchEvent(new CustomEvent(name, { detail: JSON.stringify(value) }))
//   so `event.detail` is always a JSON string.
// - gpsUpdate:     { latitude, longitude, speedKmh, accuracyMeters, timestamp }
// - gpsStatus:     plain string status message
// - obdDevice:     { name, address, transport, paired } BLE scan result
// - obdScan:       { state, message } BLE scan state
// - obdConnection: { state, transport, address, name, message, timestamp }
// - obdResponse:   { id, ok, data, error, timestamp } raw ELM327 command reply
// The ELM327 engine in obd.ts turns raw replies into validated telemetry.
// Unsupported OBD PIDs arrive as JSON null. Values are never invented here.

export type GpsState = "searching" | "fix" | "denied" | "unavailable";

export type NativeEventName =
  | "gpsUpdate"
  | "gpsStatus"
  | "obdDevice"
  | "obdScan"
  | "obdConnection"
  | "obdResponse";

export type GpsUpdate = {
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  accuracyMeters: number | null;
  timestamp: number;
};

export type ObdTelemetry = {
  rpm: number | null;
  speedKmh: number | null;
  coolantC: number | null;
  fuelLevelPct: number | null;
  fuelRateLph: number | null;
  tripKm: number | null;
  avgMileageKml: number | null;
  rangeKm: number | null;
  timestamp: number;
};

export interface KittaNativeBridge {
  obdGetBondedDevices(): string;
  obdStartScan(): void;
  obdStopScan(): void;
  obdConnect(address: string, transport: string): void;
  obdDisconnect(): void;
  obdSend(command: string, requestId: string): void;
  navGetAvailableApps(): string;
  navLaunch(appId: string, url: string): string;
  musicIsAvailable(): boolean;
  launchMusic(): string;
  phoneIsAvailable(): boolean;
  launchPhone(): string;
  getInstalledApps(): string;
  launchApp(packageName: string, activityName?: string): string;
  isAppAvailable(packageName: string, activityName?: string): boolean;
  browserOpen(url: string): string;
  browserEngineInfo(): string;
  startGpsUpdates(): void;
  getLastKnownGps(): string;
}

export type KittaNativeGps = KittaNativeBridge & {
  startGpsUpdates: () => void;
  getLastKnownGps: () => string;
};

declare global {
  interface Window {
    KittaNative?: KittaNativeBridge;
  }
}

const BRIDGE_METHODS = [
  "obdGetBondedDevices",
  "obdStartScan",
  "obdStopScan",
  "obdConnect",
  "obdDisconnect",
  "obdSend",
  "navGetAvailableApps",
  "navLaunch",
  "musicIsAvailable",
  "launchMusic",
  "phoneIsAvailable",
  "launchPhone",
  "getInstalledApps",
  "launchApp",
  "isAppAvailable",
  "browserOpen",
  "browserEngineInfo",
  "startGpsUpdates",
  "getLastKnownGps",
] as const;

/** Native GPS polling interval is 1.5 s; older data is treated as not live. */
export const OBD_STALE_MS = 10000;
/** Weak fixes (accuracy worse than this) are not used for speed or trip. */
export const GPS_MAX_ACCURACY_METERS = 60;

/** Returns the bridge only when the page has a real native object. Safe in a browser. */
export function getKittaNative(): KittaNativeBridge | null {
  if (typeof window === "undefined") return null;
  const candidate: unknown = window.KittaNative;
  if (candidate === null || typeof candidate !== "object") return null;
  const methods = candidate as Record<string, unknown>;
  const hasMethod = BRIDGE_METHODS.some(name => typeof methods[name] === "function");
  return hasMethod ? (candidate as KittaNativeBridge) : null;
}

/** True only when the bridge can start native GPS updates and read the last fix. */
export function hasNativeGps(bridge: KittaNativeBridge | null): bridge is KittaNativeGps {
  if (bridge === null) return false;
  const candidate = bridge as unknown as Record<string, unknown>;
  return typeof candidate.startGpsUpdates === "function" && typeof candidate.getLastKnownGps === "function";
}

function toFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function toNonNegative(value: unknown): number | null {
  const number = toFiniteNumber(value);
  return number !== null && number >= 0 ? number : null;
}

function parseDetail(detail: unknown): Record<string, unknown> | null {
  try {
    const value: unknown = typeof detail === "string" ? JSON.parse(detail) : detail;
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function parseStatusDetail(detail: unknown): string | null {
  if (typeof detail !== "string") return null;
  const text = detail.trim();
  return text.length > 0 ? text : null;
}

export function parseGpsUpdate(detail: unknown): GpsUpdate | null {
  const data = parseDetail(detail);
  if (!data) return null;
  const latitude = toFiniteNumber(data.latitude);
  const longitude = toFiniteNumber(data.longitude);
  if (latitude === null || longitude === null) return null;
  const timestamp = toFiniteNumber(data.timestamp);
  return {
    latitude,
    longitude,
    speedKmh: toNonNegative(data.speedKmh),
    accuracyMeters: toNonNegative(data.accuracyMeters),
    timestamp: timestamp !== null && timestamp > 0 ? timestamp : 0,
  };
}

export function parseObdTelemetry(detail: unknown): ObdTelemetry | null {
  const data = parseDetail(detail);
  if (!data) return null;
  const timestamp = toFiniteNumber(data.timestamp);
  if (timestamp === null || timestamp <= 0) return null;
  return {
    rpm: toNonNegative(data.rpm),
    speedKmh: toNonNegative(data.speedKmh),
    coolantC: toFiniteNumber(data.coolantC),
    fuelLevelPct: toNonNegative(data.fuelLevelPct),
    fuelRateLph: toNonNegative(data.fuelRateLph),
    tripKm: toNonNegative(data.tripKm),
    avgMileageKml: toNonNegative(data.avgMileageKml),
    rangeKm: toNonNegative(data.rangeKm),
    timestamp,
  };
}

/** Maps native `gpsStatus` text to the dashboard GPS state. */
export function interpretGpsStatus(status: string): { state: GpsState; message: string } {
  const text = status.trim();
  const lower = text.toLowerCase();
  if (lower.includes("permission") && (lower.includes("not granted") || lower.includes("denied"))) {
    return { state: "denied", message: "Location permission denied. Allow location for KittaCarDeck in Android settings." };
  }
  if (lower.includes("provider disabled") || lower.includes("location is disabled")) {
    return { state: "unavailable", message: "GPS provider disabled. Turn on location in Android settings." };
  }
  if (lower.includes("failed") || lower.includes("unavailable")) {
    return { state: "unavailable", message: text };
  }
  return { state: "searching", message: text };
}

export function isTelemetryFresh(timestamp: number, now: number, maxAgeMs: number = OBD_STALE_MS): boolean {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return false;
  const age = now - timestamp;
  return age >= -maxAgeMs && age <= maxAgeMs;
}

const rad = (degrees: number) => degrees * Math.PI / 180;

export function haversineMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

export type TelemetrySnapshot = {
  speedKmh: number | null;
  speedSource: "obd" | "gps" | null;
  tripKm: number | null;
  tripSource: "obd" | "gps" | null;
  rangeKm: number | null;
  avgMileageKml: number | null;
};

/**
 * Picks the values shown on the dashboard.
 * - Live OBD-II data is preferred; GPS speed is the fallback for the gauge.
 * - OBD trip is the native Java counter. It is used only when the ECU reports speed,
 *   because Java integrates trip from speed and fuel rate.
 * - Range and average mileage exist only in OBD data; they are null when the ECU
 *   does not support the needed PIDs or no adapter is connected.
 */
export function selectTelemetry(input: {
  gpsState: GpsState;
  gpsSpeedKmh: number | null;
  gpsTripKm: number | null;
  obd: ObdTelemetry | null;
  now: number;
}): TelemetrySnapshot {
  const { gpsState, gpsSpeedKmh, gpsTripKm, obd, now } = input;
  const obdLive = obd !== null && isTelemetryFresh(obd.timestamp, now);
  const obdSpeed = obdLive && obd.speedKmh !== null ? obd.speedKmh : null;
  const gpsSpeed = gpsState === "fix" && gpsSpeedKmh !== null ? gpsSpeedKmh : null;
  const obdTrip = obdLive && obd.tripKm !== null && obd.speedKmh !== null ? obd.tripKm : null;
  const gpsTrip = gpsState !== "denied" && gpsState !== "unavailable" && gpsTripKm !== null ? gpsTripKm : null;
  return {
    speedKmh: obdSpeed ?? gpsSpeed,
    speedSource: obdSpeed !== null ? "obd" : gpsSpeed !== null ? "gps" : null,
    tripKm: obdTrip ?? gpsTrip,
    tripSource: obdTrip !== null ? "obd" : gpsTrip !== null ? "gps" : null,
    rangeKm: obdLive && obd.rangeKm !== null ? obd.rangeKm : null,
    avgMileageKml: obdLive && obd.avgMileageKml !== null ? obd.avgMileageKml : null,
  };
}

/** Listens to one native window event and parses its JSON-string detail. */
export function onNativeEvent<T>(
  eventName: NativeEventName,
  parse: (detail: unknown) => T | null,
  handler: (value: T) => void,
): () => void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return () => {};
  const listener = (event: Event) => {
    const value = parse((event as CustomEvent<unknown>).detail);
    if (value !== null) handler(value);
  };
  window.addEventListener(eventName, listener);
  return () => window.removeEventListener(eventName, listener);
}
