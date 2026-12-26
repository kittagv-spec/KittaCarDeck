import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodePidValue,
  describeDtc,
  describeProtocol,
  describeSupportedPids,
  NativeObdTransport,
  OBD_PIDS,
  ObdEngine,
  parseClearDtcResponse,
  parseDtcResponse,
  parseObdAdapterList,
  parseObdConnection,
  parseObdDevice,
  parseObdPidResponse,
  parseObdResponse,
  parseObdScan,
  parseSupportedPids,
  type ObdAdapterInfo,
  type ObdEngineOptions,
  type ObdEngineStatus,
  type ObdTransport,
  type ObdTransportKind,
} from "./obd";
import {
  OBD_STALE_MS,
  type KittaNativeBridge,
  type ObdTelemetry,
} from "./kittaNative";

// ---------------------------------------------------------------------------
// Test responders and mock transport (no real vehicle data)
// ---------------------------------------------------------------------------

type Responder = (command: string) => string | Promise<string>;

const DEFAULT_SUPPORTED: Record<number, number[]> = {
  0x00: [0x05, 0x0c, 0x0d, 0x20],
  0x20: [0x2f, 0x40],
  0x40: [0x5e, 0x60],
  0x60: [],
};

function supportedResponse(base: number, pids: number[]): string {
  const bytes = [0, 0, 0, 0];
  for (const pid of pids) {
    const index = pid - base - 1;
    if (index >= 0 && index < 32) bytes[Math.floor(index / 8)] |= 1 << (7 - (index % 8));
  }
  const hex = bytes.map(byte => byte.toString(16).toUpperCase().padStart(2, "0")).join("");
  return `41${base.toString(16).toUpperCase().padStart(2, "0")}${hex}\r\r>`;
}

function elmResponder(overrides: Record<string, string> = {}, supported = DEFAULT_SUPPORTED): Responder {
  return (command: string) => {
    const upper = command.toUpperCase();
    if (upper in overrides) return overrides[upper];
    switch (upper) {
      case "ATZ": return "ELM327 v1.5\r\r>";
      case "ATDPN": return "A6\r>";
      case "0100": return supportedResponse(0x00, supported[0x00] ?? []);
      case "0120": return supportedResponse(0x20, supported[0x20] ?? []);
      case "0140": return supportedResponse(0x40, supported[0x40] ?? []);
      case "0160": return supportedResponse(0x60, supported[0x60] ?? []);
      case "010C": return "41 0C 0F A0\r\r>";
      case "010D": return "41 0D 32\r\r>";
      case "0105": return "41 05 7B\r\r>";
      case "012F": return "41 2F 8D\r\r>";
      case "015E": return "41 5E 00 50\r\r>";
      case "03": return "43 01 33 01 71 00 00\r\r>";
      case "04": return "44\r\r>";
      default: return "OK\r\r>";
    }
  };
}

class MockTransport implements ObdTransport {
  connectCalls = 0;
  disconnectCalls = 0;
  sent: string[] = [];
  connectError: Error | null = null;
  private handlers = new Set<(message: string) => void>();

  constructor(
    public readonly kind: ObdTransportKind,
    public readonly address: string,
    private readonly responder: Responder,
  ) {}

  async connect(): Promise<void> {
    this.connectCalls += 1;
    if (this.connectError) throw this.connectError;
  }

  async send(command: string): Promise<string> {
    this.sent.push(command);
    return this.responder(command);
  }

  disconnect(): void {
    this.disconnectCalls += 1;
  }

  onDisconnected(handler: (message: string) => void): () => void {
    this.handlers.add(handler);
    return () => { this.handlers.delete(handler); };
  }

  emitDisconnect(message: string): void {
    for (const handler of [...this.handlers]) handler(message);
  }
}

const classicAdapter: ObdAdapterInfo = {
  name: "OBDII",
  address: "00:11:22:33:44:55",
  transport: "classic",
  paired: true,
};

function createHarness(responder: Responder = elmResponder(), options: Partial<ObdEngineOptions> = {}) {
  const transports: MockTransport[] = [];
  const statuses: ObdEngineStatus[] = [];
  const samples: ObdTelemetry[] = [];
  let now = 1000;
  const engine = new ObdEngine({
    now: () => now,
    manualPolling: true,
    reconnectDelaysMs: [1000, 2000],
    createTransport: (kind, address) => {
      const transport = new MockTransport(kind, address, responder);
      transports.push(transport);
      return transport;
    },
    onChange: status => statuses.push(status),
    onTelemetry: telemetry => samples.push(telemetry),
    ...options,
  });
  return {
    engine,
    transports,
    statuses,
    samples,
    setNow: (value: number) => { now = value; },
  };
}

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

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Parsing tests
// ---------------------------------------------------------------------------

describe("ELM327 response parsing", () => {
  it("accepts spaced, compact, lowercase and echoed PID replies", () => {
    for (const raw of [
      "41 0C 0F A0\r\r>",
      "410C0FA0\r>",
      "010C\r41 0c 0f a0\r>",
      "SEARCHING...\r41 0C 0F A0\r>",
    ]) {
      const parsed = parseObdPidResponse(raw, OBD_PIDS.RPM, 2);
      expect(parsed.status).toBe("ok");
      expect(parsed.bytes).toEqual([0x0f, 0xa0]);
    }
  });

  it("classifies NO DATA, adapter errors, wrong PIDs and short replies", () => {
    expect(parseObdPidResponse("NO DATA\r>", OBD_PIDS.SPEED, 1).status).toBe("no_data");
    expect(parseObdPidResponse("UNABLE TO CONNECT\r>", OBD_PIDS.SPEED, 1).status).toBe("error");
    expect(parseObdPidResponse("CAN ERROR\r>", OBD_PIDS.SPEED, 1).status).toBe("error");
    expect(parseObdPidResponse("?\r>", OBD_PIDS.SPEED, 1).status).toBe("error");

    const wrongPid = parseObdPidResponse("41 0D 32\r>", OBD_PIDS.RPM, 2);
    expect(wrongPid.status).toBe("invalid");
    expect(wrongPid.bytes).toBeNull();

    expect(parseObdPidResponse("41 0C 0F\r>", OBD_PIDS.RPM, 2).status).toBe("invalid");
    expect(parseObdPidResponse("", OBD_PIDS.RPM, 2).status).toBe("invalid");
    expect(parseObdPidResponse("ELM327 v1.5\r>", OBD_PIDS.RPM, 2).status).toBe("invalid");
  });

  it("never turns an invalid reply into bytes", () => {
    for (const raw of ["NO DATA", "ERROR", "41 0D 32", "41 0C 0F", "", "??"]) {
      expect(parseObdPidResponse(raw, OBD_PIDS.RPM, 2).bytes).toBeNull();
    }
  });

  it("decodes supported PID bit masks for base and chained ranges", () => {
    expect(parseSupportedPids(0x00, supportedResponse(0x00, [0x05, 0x0c, 0x0d, 0x20])).pids)
      .toEqual([0x05, 0x0c, 0x0d, 0x20]);
    expect(parseSupportedPids(0x20, supportedResponse(0x20, [0x2f, 0x40])).pids)
      .toEqual([0x2f, 0x40]);
    expect(parseSupportedPids(0x40, supportedResponse(0x40, [0x5e, 0x60])).pids)
      .toEqual([0x5e, 0x60]);
    expect(parseSupportedPids(0x00, "NO DATA\r>").pids).toEqual([]);
    expect(parseSupportedPids(0x00, "41 00 FF").pids).toEqual([]);
  });

  it("decodes PID bytes with ELM327 formulas and keeps zero as zero", () => {
    expect(decodePidValue(OBD_PIDS.RPM, [0x0f, 0xa0])).toBe(1000);
    expect(decodePidValue(OBD_PIDS.RPM, [0x1a, 0xf8])).toBe(1726); // 6904 / 4
    expect(decodePidValue(OBD_PIDS.RPM, [0x00, 0x00])).toBe(0);
    expect(decodePidValue(OBD_PIDS.SPEED, [0x00])).toBe(0);
    expect(decodePidValue(OBD_PIDS.COOLANT, [0x28])).toBe(0); // 40 - 40
    expect(decodePidValue(OBD_PIDS.COOLANT, [0x7b])).toBe(83);
    expect(decodePidValue(OBD_PIDS.FUEL_LEVEL, [0x00])).toBe(0);
    expect(decodePidValue(OBD_PIDS.FUEL_LEVEL, [0x8d])).toBe(55.3);
    expect(decodePidValue(OBD_PIDS.FUEL_RATE, [0x00, 0x00])).toBe(0);
    expect(decodePidValue(OBD_PIDS.FUEL_RATE, [0x00, 0x50])).toBe(4);
    expect(decodePidValue(OBD_PIDS.RPM, null)).toBeNull();
    expect(decodePidValue(OBD_PIDS.RPM, [0x0f])).toBeNull();
    expect(decodePidValue(0x0b, [0x00])).toBeNull(); // unsupported PID
  });

  it("describes protocol responses and tolerates missing ones", () => {
    expect(describeProtocol("A6\r>")).toBe("Auto · ISO 15765-4 CAN (11 bit, 500 kbps)");
    expect(describeProtocol("3\r>")).toBe("ISO 9141-2");
    expect(describeProtocol("ATDPN\rA6\r>")).toContain("Auto");
    expect(describeProtocol(null)).toBeNull();
    expect(describeProtocol("???")).toBeNull();
  });

  it("describes supported PIDs for the Settings screen", () => {
    expect(describeSupportedPids([0x05, 0x0c, 0x0d, 0x2f, 0x5e]))
      .toBe("Engine RPM, Vehicle speed, Coolant temperature, Fuel level, Fuel rate");
    expect(describeSupportedPids([0x0c])).toBe("Engine RPM");
    expect(describeSupportedPids([])).toBe("None of the required PIDs");
  });

  it("parses diagnostic trouble codes, empty results and invalid replies", () => {
    const parsed = parseDtcResponse("43 01 33 01 71 00 00\r\r>");
    expect(parsed.status).toBe("ok");
    expect(parsed.codes).toEqual(["P0133", "P0171"]);
    expect(parseDtcResponse("43 03 00 00 02\r>").codes).toEqual(["P0300", "P0002"]);

    expect(parseDtcResponse("NO DATA\r>")).toMatchObject({ status: "none", codes: [] });
    expect(parseDtcResponse("43 00 00 00 00\r>")).toMatchObject({ status: "none", codes: [] });
    expect(parseDtcResponse("43 01 33 01\r>").status).toBe("invalid");
    expect(parseDtcResponse("41 0D 32\r>").status).toBe("invalid");
    expect(parseDtcResponse("CAN ERROR\r>").status).toBe("error");

    expect(describeDtc("P0133")).toContain("Oxygen sensor");
    expect(describeDtc("P1999")).toBe("Manufacturer-specific or unknown code");

    expect(parseClearDtcResponse("44\r>")).toEqual({ ok: true, message: "Diagnostic trouble codes cleared." });
    expect(parseClearDtcResponse("NO DATA\r>").ok).toBe(false);
    expect(parseClearDtcResponse("?\r>").ok).toBe(false);
    expect(parseClearDtcResponse("OK\r>").ok).toBe(false);
  });
});

describe("native adapter and event payload parsers", () => {
  it("parses bonded adapter lists with transport and paired flag", () => {
    expect(parseObdAdapterList(JSON.stringify([
      { name: "OBDII", address: "00:11:22:33:44:55", transport: "classic", paired: true },
      { name: "Vgate", address: "AA:BB:CC:DD:EE:FF", transport: "ble", paired: false },
      { address: "11:22:33:44:55:66" },
      { name: "bad" },
      null,
    ]))).toEqual([
      { name: "OBDII", address: "00:11:22:33:44:55", transport: "classic", paired: true },
      { name: "Vgate", address: "AA:BB:CC:DD:EE:FF", transport: "ble", paired: false },
      { name: "11:22:33:44:55:66", address: "11:22:33:44:55:66", transport: "classic", paired: false },
    ]);
    expect(parseObdAdapterList("not json")).toEqual([]);
    expect(parseObdAdapterList("{}")).toEqual([]);
  });

  it("parses obdDevice, obdScan, obdConnection and obdResponse events", () => {
    expect(parseObdDevice(JSON.stringify({ name: "Vgate", address: "AA:BB", transport: "ble", paired: false })))
      .toEqual({ name: "Vgate", address: "AA:BB", transport: "ble", paired: false });
    expect(parseObdDevice("{}")).toBeNull();
    expect(parseObdScan(JSON.stringify({ state: "started", message: "Scanning" })))
      .toEqual({ state: "started", message: "Scanning" });
    expect(parseObdScan(JSON.stringify({ state: "other" }))).toBeNull();
    expect(parseObdConnection(JSON.stringify({
      state: "connected", transport: "classic", address: "00:11", name: "OBDII", message: "Connected",
    }))).toMatchObject({ state: "connected", transport: "classic", address: "00:11" });
    expect(parseObdConnection(JSON.stringify({ state: "weird" }))).toBeNull();
    expect(parseObdResponse(JSON.stringify({ id: "1", ok: true, data: "OK", error: null })))
      .toEqual({ id: "1", ok: true, data: "OK", error: null });
    expect(parseObdResponse(JSON.stringify({ id: "1", ok: false, error: "Timeout" })))
      .toEqual({ id: "1", ok: false, data: null, error: "Timeout" });
    expect(parseObdResponse(JSON.stringify({ id: 1, ok: true }))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Engine tests (mocked transport)
// ---------------------------------------------------------------------------

describe("ObdEngine initialization and connection state", () => {
  it("runs the ELM327 setup, detects protocol and reads supported PID ranges", async () => {
    const harness = createHarness();
    await harness.engine.connect(classicAdapter);
    const transport = harness.transports[0];
    expect(harness.transports).toHaveLength(1);
    expect(transport.kind).toBe("classic");
    expect(transport.address).toBe(classicAdapter.address);

    const setup = transport.sent.slice(0, 12);
    expect(setup).toEqual(["ATZ", "ATE0", "ATL0", "ATS0", "ATH0", "ATSP0", "ATDPN", "0100", "0120", "0140", "0160"]);
    expect(harness.statuses.map(status => status.state)).toEqual(["connecting", "initializing", "connected"]);

    const status = harness.engine.getStatus();
    expect(status.state).toBe("connected");
    // 0x05, 0x0C, 0x0D, 0x20 (0x20 itself is the next-range bit), 0x2F, 0x40, 0x5E, 0x60
    expect(status.supportedPids).toEqual([0x05, 0x0c, 0x0d, 0x20, 0x2f, 0x40, 0x5e, 0x60]);
    expect(describeSupportedPids(status.supportedPids)).toBe("Engine RPM, Vehicle speed, Coolant temperature, Fuel level, Fuel rate");
    expect(status.adapterId).toBe("ELM327 v1.5");
    expect(status.protocol).toContain("Auto");
    expect(status.ecuStatus).toBe("ok");
    expect(status.error).toBeNull();
    harness.engine.dispose();
  });

  it("tolerates clone adapters that reject optional setup commands", async () => {
    const responder = elmResponder({ ATE0: "?", ATL0: "?", ATS0: "?", ATH0: "?", ATSP0: "?" });
    const harness = createHarness(responder);
    await harness.engine.connect(classicAdapter);
    expect(harness.engine.getStatus().state).toBe("connected");
    expect(harness.transports[0].sent).toContain("ATSP0");
    harness.engine.dispose();
  });

  it("reports a clear error when the adapter ignores reset (ATZ)", async () => {
    const base = elmResponder();
    const responder: Responder = command => {
      if (command === "ATZ") throw new Error("Adapter response timed out.");
      return base(command);
    };
    const harness = createHarness(responder, { autoReconnect: false });
    await harness.engine.connect(classicAdapter);
    expect(harness.transports[0].sent.filter(command => command === "ATZ")).toHaveLength(2);
    const status = harness.engine.getStatus();
    expect(status.state).toBe("error");
    expect(status.error).toContain("ATZ");
    expect(harness.engine.isTelemetryStale()).toBe(true);
    harness.engine.dispose();
  });

  it("reports ECU no-response when PID 0100 fails", async () => {
    const responder = elmResponder({ "0100": "UNABLE TO CONNECT\r>" });
    const harness = createHarness(responder, { autoReconnect: false });
    await harness.engine.connect(classicAdapter);
    const status = harness.engine.getStatus();
    expect(status.state).toBe("error");
    expect(status.ecuStatus).toBe("no_response");
    expect(status.error).toContain("ECU did not respond");
    harness.engine.dispose();
  });

  it("reports a transport error and keeps an idle/error status", async () => {
    const harness = createHarness();
    harness.transports.length = 0;
    const failing = new ObdEngine({
      manualPolling: true,
      createTransport: (kind, address) => {
        const transport = new MockTransport(kind, address, elmResponder());
        transport.connectError = new Error("Bluetooth adapter is off.");
        return transport;
      },
    });
    await failing.connect(classicAdapter);
    const status = failing.getStatus();
    expect(status.state).toBe("error");
    expect(status.error).toBe("Bluetooth adapter is off.");
    expect(failing.getStatus().dtcMessage).toBe("");
    failing.dispose();
    harness.engine.dispose();
  });

  it("ignores duplicate connect requests for the same adapter", async () => {
    const harness = createHarness();
    await harness.engine.connect(classicAdapter);
    await harness.engine.connect(classicAdapter);
    expect(harness.transports).toHaveLength(1);
    expect(harness.transports[0].connectCalls).toBe(1);
    harness.engine.dispose();
  });
});

describe("ObdEngine telemetry validation", () => {
  it("polls only supported PIDs and leaves unsupported values null", async () => {
    const supported: Record<number, number[]> = { 0x00: [0x0d], 0x20: [], 0x40: [], 0x60: [] };
    const harness = createHarness(elmResponder({}, supported));
    await harness.engine.connect(classicAdapter);
    expect(harness.engine.getStatus().supportedPids).toEqual([0x0d]);
    const transport = harness.transports[0];
    transport.sent.length = 0;

    const sample = await harness.engine.pollOnce();
    expect(transport.sent).toEqual(["010D"]);
    expect(sample).toMatchObject({
      rpm: null,
      speedKmh: 50,
      coolantC: null,
      fuelLevelPct: null,
      fuelRateLph: null,
      tripKm: 0,
      avgMileageKml: null,
      rangeKm: null,
    });
    expect(harness.samples).toHaveLength(1);
    harness.engine.dispose();
  });

  it("does not poll fuel rate when PID 5E is not supported", async () => {
    const supported: Record<number, number[]> = {
      0x00: [0x0c, 0x0d, 0x20],
      0x20: [0x40],
      0x40: [0x60],
      0x60: [],
    };
    const harness = createHarness(elmResponder({}, supported));
    await harness.engine.connect(classicAdapter);
    const transport = harness.transports[0];
    transport.sent.length = 0;
    const sample = await harness.engine.pollOnce();
    expect(transport.sent).toEqual(["010C", "010D"]);
    expect(sample?.rpm).toBe(1000);
    expect(sample?.speedKmh).toBe(50);
    expect(sample?.fuelRateLph).toBeNull();
    expect(sample?.avgMileageKml).toBeNull();
    expect(sample?.rangeKm).toBeNull();
    harness.engine.dispose();
  });

  it("keeps zero values as zero and does not confuse them with null", async () => {
    const responder = elmResponder({
      "010C": "41 0C 00 00\r>",
      "010D": "41 0D 00\r>",
      "0105": "41 05 28\r>",
      "012F": "41 2F 00\r>",
      "015E": "41 5E 00 00\r>",
    });
    const harness = createHarness(responder);
    await harness.engine.connect(classicAdapter);
    const sample = await harness.engine.pollOnce();
    expect(sample).toMatchObject({
      rpm: 0, speedKmh: 0, coolantC: 0, fuelLevelPct: 0, fuelRateLph: 0,
      tripKm: 0, avgMileageKml: null, rangeKm: null,
    });
    expect(sample?.rpm).not.toBeNull();
    expect(sample?.speedKmh).not.toBeNull();
    harness.engine.dispose();
  });

  it("rejects malformed ECU replies and stops after repeated empty polls", async () => {
    const responder = elmResponder({
      "010C": "41 0C 0F\r>",
      "010D": "NO DATA\r>",
      "0105": "41 0D 32\r>",
      "012F": "???\r>",
      "015E": "UNABLE TO CONNECT\r>",
    });
    const harness = createHarness(responder, { autoReconnect: false });
    await harness.engine.connect(classicAdapter);
    expect(await harness.engine.pollOnce()).toBeNull();
    expect(harness.engine.getStatus().ecuStatus).toBe("no_response");
    expect(harness.samples).toHaveLength(0);

    await harness.engine.pollOnce();
    await harness.engine.pollOnce();
    expect(harness.engine.getStatus().state).toBe("error");
    expect(harness.engine.getStatus().error).toContain("ECU stopped responding");
    harness.engine.dispose();
  });

  it("drops invalid single PID values while keeping valid ones", async () => {
    const responder = elmResponder({ "010D": "NO DATA\r>", "0105": "41 05\r>" });
    const harness = createHarness(responder);
    await harness.engine.connect(classicAdapter);
    const sample = await harness.engine.pollOnce();
    expect(sample).toMatchObject({ rpm: 1000, speedKmh: null, coolantC: null, fuelLevelPct: 55.3, fuelRateLph: 4 });
    harness.engine.dispose();
  });

  it("accumulates trip, average mileage and range only from valid data", async () => {
    const harness = createHarness();
    await harness.engine.connect(classicAdapter);

    harness.setNow(1000);
    const first = await harness.engine.pollOnce();
    expect(first?.tripKm).toBe(0);
    expect(first?.avgMileageKml).toBeNull();
    expect(first?.rangeKm).toBeNull();

    // 10 s later: integrates 50 km/h and 4 L/h for 10 s.
    harness.setNow(11000);
    const second = await harness.engine.pollOnce();
    expect(second?.tripKm).toBeCloseTo(50 * (10 / 3600), 3);
    expect(second?.avgMileageKml).toBeNull(); // not enough fuel used yet

    harness.setNow(21000);
    const third = await harness.engine.pollOnce();
    expect(third?.tripKm).toBeCloseTo(0.28, 2);
    expect(third?.avgMileageKml).toBeCloseTo(12.5, 1);
    expect(third?.rangeKm).not.toBeNull();
    expect(third?.rangeKm).toBeGreaterThan(200);
    expect(third?.rangeKm).toBeLessThan(300);

    harness.engine.resetTrip();
    harness.setNow(31000);
    const fourth = await harness.engine.pollOnce();
    expect(fourth?.tripKm).toBe(0);
    expect(fourth?.avgMileageKml).toBeNull();
    expect(fourth?.rangeKm).toBeNull();
    harness.engine.dispose();
  });

  it("marks telemetry fresh and stale from the last valid response timestamp", async () => {
    const harness = createHarness();
    await harness.engine.connect(classicAdapter);
    expect(harness.engine.isTelemetryStale()).toBe(true);

    harness.setNow(5000);
    await harness.engine.pollOnce();
    expect(harness.engine.getStatus().lastResponseAt).toBe(5000);
    expect(harness.engine.isTelemetryStale()).toBe(false);

    harness.setNow(5000 + OBD_STALE_MS);
    expect(harness.engine.isTelemetryStale()).toBe(false);
    harness.setNow(5000 + OBD_STALE_MS + 1);
    expect(harness.engine.isTelemetryStale()).toBe(true);
    harness.engine.dispose();
  });
});

describe("ObdEngine diagnostics", () => {
  it("reads stored DTCs with decoded descriptions and clears them", async () => {
    const harness = createHarness();
    await harness.engine.connect(classicAdapter);

    const codes = await harness.engine.readDtcs();
    expect(codes).toEqual([
      { code: "P0133", description: describeDtc("P0133") },
      { code: "P0171", description: describeDtc("P0171") },
    ]);
    const status = harness.engine.getStatus();
    expect(status.dtcCodes).toHaveLength(2);
    expect(status.dtcMessage).toContain("2 stored codes");

    const cleared = await harness.engine.clearDtcs();
    expect(cleared).toBe(true);
    expect(harness.engine.getStatus().dtcCodes).toEqual([]);
    expect(harness.engine.getStatus().dtcMessage).toBe("Diagnostic trouble codes cleared.");
    expect(harness.transports[0].sent).toContain("03");
    expect(harness.transports[0].sent).toContain("04");
    harness.engine.dispose();
  });

  it("reports no codes and clear refusal without inventing data", async () => {
    const responder = elmResponder({ "03": "NO DATA\r>", "04": "NO DATA\r>" });
    const harness = createHarness(responder);
    await harness.engine.connect(classicAdapter);
    expect(await harness.engine.readDtcs()).toEqual([]);
    expect(harness.engine.getStatus().dtcMessage).toBe("No stored diagnostic trouble codes.");
    expect(await harness.engine.clearDtcs()).toBe(false);
    expect(harness.engine.getStatus().dtcMessage).toContain("did not confirm");
    harness.engine.dispose();
  });

  it("refuses DTC actions when not connected", async () => {
    const harness = createHarness();
    expect(await harness.engine.readDtcs()).toEqual([]);
    expect(harness.engine.getStatus().dtcMessage).toBe("Connect an adapter first.");
    expect(await harness.engine.clearDtcs()).toBe(false);
    harness.engine.dispose();
  });
});

describe("ObdEngine reconnect and shutdown", () => {
  it("auto-reconnects to the same selected adapter after a disconnect", async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    const bleAdapter: ObdAdapterInfo = { name: "Vgate", address: "AA:BB:CC:DD:EE:FF", transport: "ble", paired: false };
    await harness.engine.connect(bleAdapter);
    harness.transports[0].emitDisconnect("Bluetooth link lost");

    expect(harness.engine.getStatus().state).toBe("reconnecting");
    expect(harness.engine.getStatus().reconnectAttempt).toBe(1);
    expect(harness.transports[0].disconnectCalls).toBeGreaterThan(0);

    await vi.advanceTimersByTimeAsync(999);
    expect(harness.transports).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await flush();

    expect(harness.transports).toHaveLength(2);
    expect(harness.transports[1].kind).toBe("ble");
    expect(harness.transports[1].address).toBe(bleAdapter.address);
    expect(harness.engine.getStatus().state).toBe("connected");
    expect(harness.engine.getStatus().reconnectAttempt).toBe(0);
    harness.engine.dispose();
  });

  it("reinitializes after an ignition cycle on a new connection", async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    await harness.engine.connect(classicAdapter);
    await harness.engine.pollOnce();
    expect(harness.transports[0].sent.filter(command => command === "ATZ")).toHaveLength(1);

    // Ignition off: adapter is still powered but the ECU stops answering.
    harness.transports[0].emitDisconnect("ECU stopped responding.");
    await vi.advanceTimersByTimeAsync(1000);
    await flush();

    expect(harness.transports).toHaveLength(2);
    expect(harness.transports[1].sent.filter(command => command === "ATZ")).toHaveLength(1);
    expect(harness.transports[1].sent).toContain("0100");
    expect(harness.engine.getStatus().state).toBe("connected");
    harness.engine.dispose();
  });

  it("backs off when reconnect attempts fail", async () => {
    vi.useFakeTimers();
    const transports: MockTransport[] = [];
    const engine = new ObdEngine({
      manualPolling: true,
      reconnectDelaysMs: [1000, 5000],
      createTransport: (kind, address) => {
        const transport = new MockTransport(kind, address, elmResponder());
        if (transports.length >= 1) transport.connectError = new Error("Adapter not in range.");
        transports.push(transport);
        return transport;
      },
    });
    await engine.connect(classicAdapter);
    transports[0].emitDisconnect("Bluetooth link lost");

    await vi.advanceTimersByTimeAsync(1000);
    await flush();
    expect(transports).toHaveLength(2);
    expect(engine.getStatus().state).toBe("reconnecting");
    expect(engine.getStatus().reconnectAttempt).toBe(2);

    await vi.advanceTimersByTimeAsync(4999);
    expect(transports).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(transports).toHaveLength(3);
    expect(engine.getStatus().reconnectAttempt).toBe(3);
    engine.dispose();
  });

  it("manual disconnect stops automatic reconnect", async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    await harness.engine.connect(classicAdapter);
    harness.transports[0].emitDisconnect("Bluetooth link lost");
    expect(harness.engine.getStatus().state).toBe("reconnecting");

    harness.engine.disconnect();
    expect(harness.engine.getStatus().state).toBe("disconnected");
    await vi.advanceTimersByTimeAsync(60000);
    await flush();
    expect(harness.transports).toHaveLength(1);

    // A new user connect still works after a manual disconnect.
    await harness.engine.connect(classicAdapter);
    expect(harness.transports).toHaveLength(2);
    expect(harness.engine.getStatus().state).toBe("connected");
    harness.engine.dispose();
  });

  it("reconnect action reopens the previously selected adapter", async () => {
    const harness = createHarness();
    await harness.engine.connect(classicAdapter);
    harness.engine.disconnect();
    await harness.engine.reconnect();
    expect(harness.transports).toHaveLength(2);
    expect(harness.transports[1].address).toBe(classicAdapter.address);
    expect(harness.engine.getStatus().state).toBe("connected");
    harness.engine.dispose();
  });

  it("does not reconnect when automatic reconnect is disabled", async () => {
    vi.useFakeTimers();
    const harness = createHarness(elmResponder(), { autoReconnect: false });
    await harness.engine.connect(classicAdapter);
    harness.transports[0].emitDisconnect("Bluetooth link lost");
    expect(harness.engine.getStatus().state).toBe("error");
    await vi.advanceTimersByTimeAsync(60000);
    expect(harness.transports).toHaveLength(1);
    harness.engine.dispose();
  });

  it("releases the transport and timers on dispose", async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    await harness.engine.connect(classicAdapter);
    harness.transports[0].emitDisconnect("Bluetooth link lost");
    harness.engine.dispose();
    await vi.advanceTimersByTimeAsync(60000);
    expect(harness.transports).toHaveLength(1);
    expect(harness.transports[0].disconnectCalls).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Native transport abstraction tests (Classic and BLE, mocked window/bridge)
// ---------------------------------------------------------------------------

function fakeNativeBridge() {
  const calls = {
    connect: [] as { address: string; transport: string }[],
    disconnect: 0,
    sends: [] as { command: string; requestId: string }[],
  };
  const bridge: KittaNativeBridge = {
    obdGetBondedDevices: () => "[]",
    obdStartScan: () => {},
    obdStopScan: () => {},
    obdConnect: (address, transport) => { calls.connect.push({ address, transport }); },
    obdDisconnect: () => { calls.disconnect += 1; },
    obdSend: (command, requestId) => { calls.sends.push({ command, requestId }); },
    startGpsUpdates: () => {},
    getLastKnownGps: () => "{}",
  };
  return { bridge, calls };
}

describe("NativeObdTransport", () => {
  it.each(["classic", "ble"] as const)("connects, sends raw commands and cleans up for %s", async kind => {
    const win = fakeWindow();
    vi.stubGlobal("window", win);
    const { bridge, calls } = fakeNativeBridge();
    const address = "AA:BB:CC:DD:EE:FF";
    const transport = new NativeObdTransport(bridge, kind, address);

    const connectPromise = transport.connect(2000);
    expect(calls.connect).toEqual([{ address, transport: kind }]);
    win.dispatch("obdConnection", JSON.stringify({ state: "connecting", transport: kind, address, name: "ELM327", message: "Connecting" }));
    win.dispatch("obdConnection", JSON.stringify({ state: "connected", transport: kind, address, name: "ELM327", message: "Connected" }));
    await connectPromise;

    const sendPromise = transport.send("ATZ", 1000);
    expect(calls.sends).toHaveLength(1);
    expect(calls.sends[0].command).toBe("ATZ");
    win.dispatch("obdResponse", JSON.stringify({ id: calls.sends[0].requestId, ok: true, data: "ELM327 v1.5\r>", error: null }));
    await expect(sendPromise).resolves.toBe("ELM327 v1.5\r>");

    transport.disconnect();
    expect(calls.disconnect).toBe(1);
    expect(win.count("obdConnection")).toBe(0);
    expect(win.count("obdResponse")).toBe(0);
  });

  it("ignores events for another adapter address", async () => {
    const win = fakeWindow();
    vi.stubGlobal("window", win);
    const { bridge } = fakeNativeBridge();
    const transport = new NativeObdTransport(bridge, "classic", "00:11:22:33:44:55");
    const connectPromise = transport.connect(2000);
    win.dispatch("obdConnection", JSON.stringify({ state: "connected", transport: "classic", address: "99:99:99:99:99:99", name: "Other", message: "Connected" }));
    win.dispatch("obdConnection", JSON.stringify({ state: "connected", transport: "classic", address: "00:11:22:33:44:55", name: "OBDII", message: "Connected" }));
    await connectPromise;
    transport.disconnect();
  });

  it("rejects connect on an error event with the native message", async () => {
    const win = fakeWindow();
    vi.stubGlobal("window", win);
    const { bridge, calls } = fakeNativeBridge();
    const transport = new NativeObdTransport(bridge, "classic", "00:11:22:33:44:55");
    const connectPromise = transport.connect(2000);
    win.dispatch("obdConnection", JSON.stringify({
      state: "error", transport: "classic", address: "00:11:22:33:44:55", name: "OBDII",
      message: "Connection failed: adapter not in range",
    }));
    await expect(connectPromise).rejects.toThrow("adapter not in range");
    expect(calls.disconnect).toBe(1);
    transport.disconnect();
  });

  it("rejects a pending command and reports disconnects", async () => {
    const win = fakeWindow();
    vi.stubGlobal("window", win);
    const { bridge, calls } = fakeNativeBridge();
    const address = "AA:BB:CC:DD:EE:FF";
    const transport = new NativeObdTransport(bridge, "ble", address);
    const lost: string[] = [];
    transport.onDisconnected(message => lost.push(message));

    const connectPromise = transport.connect(2000);
    win.dispatch("obdConnection", JSON.stringify({ state: "connected", transport: "ble", address, name: "Vgate", message: "Connected" }));
    await connectPromise;

    const sendPromise = transport.send("0100", 1000);
    win.dispatch("obdConnection", JSON.stringify({ state: "disconnected", transport: "ble", address, name: "Vgate", message: "Adapter disconnected" }));
    await expect(sendPromise).rejects.toThrow("Adapter disconnected");
    expect(lost).toEqual(["Adapter disconnected"]);

    const failedSend = transport.send("010D", 1000);
    const id = calls.sends[calls.sends.length - 1].requestId;
    win.dispatch("obdResponse", JSON.stringify({ id, ok: false, data: null, error: "Adapter response timed out." }));
    await expect(failedSend).rejects.toThrow("Adapter response timed out.");
    transport.disconnect();
  });

  it("ignores responses for unknown request ids", async () => {
    const win = fakeWindow();
    vi.stubGlobal("window", win);
    const { bridge, calls } = fakeNativeBridge();
    const transport = new NativeObdTransport(bridge, "classic", "00:11:22:33:44:55");
    const connectPromise = transport.connect(2000);
    win.dispatch("obdConnection", JSON.stringify({ state: "connected", transport: "classic", address: "00:11:22:33:44:55", name: "OBDII", message: "Connected" }));
    await connectPromise;
    const sendPromise = transport.send("010D", 1000);
    win.dispatch("obdResponse", JSON.stringify({ id: "not-the-id", ok: true, data: "41 0D 10", error: null }));
    win.dispatch("obdResponse", JSON.stringify({ id: calls.sends[0].requestId, ok: true, data: "41 0D 32", error: null }));
    await expect(sendPromise).resolves.toBe("41 0D 32");
    transport.disconnect();
  });

  it("drives ObdEngine through the native bridge for BLE", async () => {
    const win = fakeWindow();
    vi.stubGlobal("window", win);
    const elm = elmResponder();
    let connectedTransport = "";
    const bridge: KittaNativeBridge = {
      obdGetBondedDevices: () => "[]",
      obdStartScan: () => {},
      obdStopScan: () => {},
      obdConnect: (address, transport) => {
        connectedTransport = transport;
        win.dispatch("obdConnection", JSON.stringify({ state: "connected", transport, address, name: "Vgate", message: "Connected" }));
      },
      obdDisconnect: () => {},
      obdSend: (command, requestId) => {
        const data = elm(command);
        win.dispatch("obdResponse", JSON.stringify({ id: requestId, ok: true, data: typeof data === "string" ? data : "", error: null }));
      },
      startGpsUpdates: () => {},
      getLastKnownGps: () => "{}",
    };
    const engine = new ObdEngine({
      manualPolling: true,
      createTransport: (kind, address) => new NativeObdTransport(bridge, kind, address),
    });
    const bleAdapter: ObdAdapterInfo = { name: "Vgate", address: "AA:BB:CC:DD:EE:FF", transport: "ble", paired: false };
    await engine.connect(bleAdapter);
    expect(connectedTransport).toBe("ble");
    expect(engine.getStatus().state).toBe("connected");
    expect(engine.getStatus().supportedPids).toContain(OBD_PIDS.FUEL_RATE);

    const sample = await engine.pollOnce();
    expect(sample).toMatchObject({ rpm: 1000, speedKmh: 50, coolantC: 83, fuelLevelPct: 55.3, fuelRateLph: 4 });
    engine.dispose();
    expect(win.count("obdConnection")).toBe(0);
  });
});
