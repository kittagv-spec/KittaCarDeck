import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getKittaNative,
  hasNativeGps,
  haversineMeters,
  interpretGpsStatus,
  isTelemetryFresh,
  onNativeEvent,
  parseGpsUpdate,
  parseObdTelemetry,
  parseStatusDetail,
  selectTelemetry,
  OBD_STALE_MS,
  type GpsUpdate,
  type KittaNativeBridge,
  type ObdTelemetry,
} from "./kittaNative";

const fullBridge: KittaNativeBridge = {
  obdGetBondedDevices: () => "[]",
  obdStartScan: () => {},
  obdStopScan: () => {},
  obdConnect: () => {},
  obdDisconnect: () => {},
  obdSend: () => {},
  navGetAvailableApps: () => "[]",
  navLaunch: () => "{}",
  musicIsAvailable: () => false,
  launchMusic: () => "{}",
  phoneIsAvailable: () => false,
  launchPhone: () => "{}",
  getInstalledApps: () => "[]",
  launchApp: () => "{}",
  isAppAvailable: () => false,
  browserOpen: () => "{}",
  browserEngineInfo: () => "{}",
  startGpsUpdates: () => {},
  getLastKnownGps: () => "{}",
};

type Listener = (event: Event) => void;

function fakeWindow() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    addEventListener: (name: string, listener: Listener) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(listener);
    },
    removeEventListener: (name: string, listener: Listener) => {
      listeners.get(name)?.delete(listener);
    },
    dispatch: (name: string, detail: unknown) => {
      for (const listener of [...(listeners.get(name) ?? [])]) {
        listener({ detail } as unknown as Event);
      }
    },
    count: (name: string) => listeners.get(name)?.size ?? 0,
  };
}

const obdPayload = (overrides: Partial<ObdTelemetry> = {}): ObdTelemetry => ({
  rpm: 1800,
  speedKmh: 48,
  coolantC: 85,
  fuelLevelPct: 55,
  fuelRateLph: 2.4,
  tripKm: 12.5,
  avgMileageKml: 16.2,
  rangeKm: 374,
  timestamp: 100000,
  ...overrides,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("KittaNative bridge detection and fallback", () => {
  it("returns null in a browser without KittaNative", () => {
    vi.stubGlobal("window", {});
    expect(getKittaNative()).toBeNull();
    expect(hasNativeGps(null)).toBe(false);
  });

  it("returns null when the native object has no bridge functions", () => {
    vi.stubGlobal("window", { KittaNative: { version: "1" } });
    expect(getKittaNative()).toBeNull();
  });

  it("uses native GPS only when both GPS methods exist", () => {
    vi.stubGlobal("window", { KittaNative: fullBridge });
    const bridge = getKittaNative();
    expect(bridge).toBe(fullBridge);
    expect(hasNativeGps(bridge)).toBe(true);

    const partial = { obdSend: () => {} } as unknown as KittaNativeBridge;
    vi.stubGlobal("window", { KittaNative: partial });
    const found = getKittaNative();
    expect(found).toBe(partial);
    expect(hasNativeGps(found)).toBe(false);
  });
});

describe("native event contract", () => {
  it("parses gpsUpdate events whose detail is a JSON string", () => {
    const win = fakeWindow();
    vi.stubGlobal("window", win);
    const updates: GpsUpdate[] = [];
    const off = onNativeEvent("gpsUpdate", parseGpsUpdate, update => updates.push(update));

    win.dispatch("gpsUpdate", JSON.stringify({ latitude: 12.9716, longitude: 77.5946, speedKmh: 36.5, accuracyMeters: 8, timestamp: 1000 }));
    expect(updates).toEqual([{ latitude: 12.9716, longitude: 77.5946, speedKmh: 36.5, accuracyMeters: 8, timestamp: 1000 }]);

    win.dispatch("gpsUpdate", JSON.stringify({}));
    win.dispatch("gpsUpdate", "not json");
    expect(updates).toHaveLength(1);

    off();
    expect(win.count("gpsUpdate")).toBe(0);
    win.dispatch("gpsUpdate", JSON.stringify({ latitude: 1, longitude: 2, speedKmh: 5, accuracyMeters: 5, timestamp: 9 }));
    expect(updates).toHaveLength(1);
  });

  it("parses obdTelemetry events and keeps unsupported null PIDs as null", () => {
    const win = fakeWindow();
    vi.stubGlobal("window", win);
    const samples: ObdTelemetry[] = [];
    const off = onNativeEvent("obdTelemetry", parseObdTelemetry, sample => samples.push(sample));

    win.dispatch("obdTelemetry", JSON.stringify({
      rpm: 850, speedKmh: 42, coolantC: 85, fuelLevelPct: 55.3,
      fuelRateLph: null, tripKm: 1.25, avgMileageKml: null, rangeKm: null, timestamp: 1700000000000,
    }));
    expect(samples).toEqual([{
      rpm: 850, speedKmh: 42, coolantC: 85, fuelLevelPct: 55.3,
      fuelRateLph: null, tripKm: 1.25, avgMileageKml: null, rangeKm: null, timestamp: 1700000000000,
    }]);

    win.dispatch("obdTelemetry", JSON.stringify({ speedKmh: 42 }));
    win.dispatch("obdTelemetry", "{broken");
    expect(samples).toHaveLength(1);
    off();
  });

  it("reads gpsStatus text events", () => {
    const win = fakeWindow();
    vi.stubGlobal("window", win);
    const statuses: string[] = [];
    const offGps = onNativeEvent("gpsStatus", parseStatusDetail, status => statuses.push(status));

    win.dispatch("gpsStatus", "Location permission not granted");
    win.dispatch("gpsStatus", "");
    win.dispatch("gpsStatus", { message: "object detail is not part of the contract" });
    expect(statuses).toEqual(["Location permission not granted"]);
    offGps();
  });

  it("rejects malformed GPS and OBD payloads", () => {
    expect(parseGpsUpdate("{}")).toBeNull();
    expect(parseGpsUpdate("null")).toBeNull();
    expect(parseGpsUpdate(JSON.stringify({ latitude: "12", longitude: 77 }))).toBeNull();
    expect(parseGpsUpdate(JSON.stringify({ latitude: 12, longitude: 77, speedKmh: null, accuracyMeters: null, timestamp: 0 })))
      .toEqual({ latitude: 12, longitude: 77, speedKmh: null, accuracyMeters: null, timestamp: 0 });
    expect(parseObdTelemetry("[]")).toBeNull();
    expect(parseObdTelemetry(JSON.stringify({ speedKmh: 42 }))).toBeNull();
    expect(parseObdTelemetry(JSON.stringify({ ...obdPayload(), speedKmh: -5, rangeKm: "many" })))
      .toMatchObject({ speedKmh: null, rangeKm: null });
    expect(parseStatusDetail(123)).toBeNull();
    expect(parseStatusDetail("   ")).toBeNull();
  });

  it("maps native gpsStatus messages to dashboard states", () => {
    expect(interpretGpsStatus("Location permission not granted").state).toBe("denied");
    expect(interpretGpsStatus("GPS provider disabled").state).toBe("unavailable");
    expect(interpretGpsStatus("GPS start failed: no provider").state).toBe("unavailable");
    expect(interpretGpsStatus("Native GPS updates active").state).toBe("searching");
    expect(interpretGpsStatus("GPS provider enabled").state).toBe("searching");
  });
});

describe("telemetry selection", () => {
  const base = { gpsState: "searching" as const, gpsSpeedKmh: null, gpsTripKm: null, obd: null, now: 100000 };

  it("shows nothing measurable when no GPS fix and no OBD data exist", () => {
    expect(selectTelemetry(base)).toEqual({
      speedKmh: null, speedSource: null, tripKm: null, tripSource: null, rangeKm: null, avgMileageKml: null,
    });
  });

  it("uses GPS speed and GPS trip when native GPS has a fix", () => {
    expect(selectTelemetry({ ...base, gpsState: "fix", gpsSpeedKmh: 52.4, gpsTripKm: 3.2 })).toEqual({
      speedKmh: 52.4, speedSource: "gps", tripKm: 3.2, tripSource: "gps", rangeKm: null, avgMileageKml: null,
    });
  });

  it("hides GPS speed and trip when permission is denied or GPS is unavailable", () => {
    for (const gpsState of ["denied", "unavailable"] as const) {
      expect(selectTelemetry({ ...base, gpsState, gpsSpeedKmh: 52.4, gpsTripKm: 3.2 })).toMatchObject({
        speedKmh: null, speedSource: null, tripKm: null, tripSource: null,
      });
    }
  });

  it("prefers live OBD-II speed, trip, range and mileage over GPS values", () => {
    expect(selectTelemetry({
      ...base,
      gpsState: "fix",
      gpsSpeedKmh: 50,
      gpsTripKm: 4,
      obd: obdPayload({ timestamp: base.now - 1500 }),
    })).toEqual({
      speedKmh: 48, speedSource: "obd", tripKm: 12.5, tripSource: "obd", rangeKm: 374, avgMileageKml: 16.2,
    });
  });

  it("falls back to GPS speed when the ECU does not report vehicle speed", () => {
    const result = selectTelemetry({
      ...base,
      gpsState: "fix",
      gpsSpeedKmh: 44,
      obd: obdPayload({ speedKmh: null, tripKm: 0, rangeKm: null, avgMileageKml: null }),
    });
    expect(result).toEqual({
      speedKmh: 44, speedSource: "gps", tripKm: null, tripSource: null, rangeKm: null, avgMileageKml: null,
    });
  });

  it("does not show a native OBD trip of 0 when the speed PID is unsupported", () => {
    const result = selectTelemetry({
      ...base,
      gpsState: "fix",
      gpsTripKm: 1.5,
      obd: obdPayload({ speedKmh: null, tripKm: 0 }),
    });
    expect(result.tripKm).toBe(1.5);
    expect(result.tripSource).toBe("gps");
  });

  it("ignores stale OBD telemetry and uses GPS again", () => {
    const now = base.now;
    const result = selectTelemetry({
      ...base,
      gpsState: "fix",
      gpsSpeedKmh: 30,
      gpsTripKm: 2,
      now,
      obd: obdPayload({ timestamp: now - OBD_STALE_MS - 1, speedKmh: 80, rangeKm: 500 }),
    });
    expect(result).toEqual({
      speedKmh: 30, speedSource: "gps", tripKm: 2, tripSource: "gps", rangeKm: null, avgMileageKml: null,
    });
  });

  it("accepts a valid OBD trip of 0 when the ECU reports speed", () => {
    const result = selectTelemetry({ ...base, obd: obdPayload({ speedKmh: 0, tripKm: 0, avgMileageKml: null, rangeKm: null }), now: base.now });
    expect(result).toEqual({
      speedKmh: 0, speedSource: "obd", tripKm: 0, tripSource: "obd", rangeKm: null, avgMileageKml: null,
    });
  });

  it("checks telemetry freshness edges", () => {
    expect(isTelemetryFresh(base.now, base.now)).toBe(true);
    expect(isTelemetryFresh(base.now - OBD_STALE_MS, base.now)).toBe(true);
    expect(isTelemetryFresh(base.now - OBD_STALE_MS - 1, base.now)).toBe(false);
    expect(isTelemetryFresh(0, base.now)).toBe(false);
    expect(isTelemetryFresh(Number.NaN, base.now)).toBe(false);
  });
});

describe("GPS trip distance", () => {
  it("returns zero for the same point and ~111 m for 0.001 degrees of latitude", () => {
    expect(haversineMeters({ latitude: 12.9716, longitude: 77.5946 }, { latitude: 12.9716, longitude: 77.5946 })).toBe(0);
    const meters = haversineMeters({ latitude: 12.9716, longitude: 77.5946 }, { latitude: 12.9726, longitude: 77.5946 });
    expect(meters).toBeGreaterThan(110);
    expect(meters).toBeLessThan(112);
  });
});
