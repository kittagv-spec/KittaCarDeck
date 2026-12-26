// ELM327 OBD-II engine and Bluetooth transport wrappers.
//
// Native Android only moves raw text (see ObdBridge.java). This file owns all
// ELM327 setup, supported-PID checks, response validation, telemetry
// calculation, diagnostic trouble codes, and reconnect logic. Every transport
// can be replaced with a mock for tests; no test values reach production.

import {
  OBD_STALE_MS,
  onNativeEvent,
  type KittaNativeBridge,
  type ObdTelemetry,
} from "./kittaNative";

export type ObdTransportKind = "classic" | "ble";

export type ObdAdapterInfo = {
  name: string;
  address: string;
  transport: ObdTransportKind;
  paired: boolean;
};

export const OBD_PIDS = {
  COOLANT: 0x05,
  RPM: 0x0c,
  SPEED: 0x0d,
  FUEL_LEVEL: 0x2f,
  FUEL_RATE: 0x5e,
} as const;

export const TANK_CAPACITY_L = 42;
export const POLL_INTERVAL_MS = 1000;
export const COMMAND_TIMEOUT_MS = 2500;
export const CONNECT_TIMEOUT_MS = 15000;
export const RECONNECT_DELAYS_MS = [2000, 4000, 8000, 15000] as const;

const PID_LABELS: Record<number, string> = {
  [OBD_PIDS.RPM]: "Engine RPM",
  [OBD_PIDS.SPEED]: "Vehicle speed",
  [OBD_PIDS.COOLANT]: "Coolant temperature",
  [OBD_PIDS.FUEL_LEVEL]: "Fuel level",
  [OBD_PIDS.FUEL_RATE]: "Fuel rate",
};

export function describeSupportedPids(pids: number[]): string {
  const order = [OBD_PIDS.RPM, OBD_PIDS.SPEED, OBD_PIDS.COOLANT, OBD_PIDS.FUEL_LEVEL, OBD_PIDS.FUEL_RATE];
  const labels = order.filter(pid => pids.includes(pid)).map(pid => PID_LABELS[pid]);
  return labels.length > 0 ? labels.join(", ") : "None of the required PIDs";
}

// ---------------------------------------------------------------------------
// Native event payloads and adapter discovery
// ---------------------------------------------------------------------------

function parseJsonObject(detail: unknown): Record<string, unknown> | null {
  try {
    const value: unknown = typeof detail === "string" ? JSON.parse(detail) : detail;
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

function toTransport(value: unknown): ObdTransportKind {
  return value === "ble" ? "ble" : "classic";
}

function parseAdapterEntry(value: unknown): ObdAdapterInfo | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  if (typeof entry.address !== "string" || entry.address.length === 0) return null;
  const name = typeof entry.name === "string" && entry.name.trim().length > 0 ? entry.name.trim() : entry.address;
  return { name, address: entry.address, transport: toTransport(entry.transport), paired: entry.paired === true };
}

export function parseObdAdapterList(json: string): ObdAdapterInfo[] {
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    const adapters: ObdAdapterInfo[] = [];
    for (const item of value) {
      const parsed = parseAdapterEntry(item);
      if (parsed) adapters.push(parsed);
    }
    return adapters;
  } catch {
    return [];
  }
}

export function parseObdDevice(detail: unknown): ObdAdapterInfo | null {
  return parseAdapterEntry(parseJsonObject(detail));
}

export type ObdScanEvent = { state: "started" | "stopped" | "error"; message: string };

export function parseObdScan(detail: unknown): ObdScanEvent | null {
  const data = parseJsonObject(detail);
  if (!data) return null;
  if (data.state !== "started" && data.state !== "stopped" && data.state !== "error") return null;
  return { state: data.state, message: typeof data.message === "string" ? data.message : "" };
}

export type ObdConnectionEvent = {
  state: "connecting" | "connected" | "disconnected" | "error";
  transport: ObdTransportKind | null;
  address: string | null;
  name: string | null;
  message: string;
};

export function parseObdConnection(detail: unknown): ObdConnectionEvent | null {
  const data = parseJsonObject(detail);
  if (!data) return null;
  const state = data.state;
  if (state !== "connecting" && state !== "connected" && state !== "disconnected" && state !== "error") return null;
  return {
    state,
    transport: typeof data.transport === "string" ? toTransport(data.transport) : null,
    address: typeof data.address === "string" ? data.address : null,
    name: typeof data.name === "string" ? data.name : null,
    message: typeof data.message === "string" ? data.message : "",
  };
}

export type ObdRawResponse = { id: string; ok: boolean; data: string | null; error: string | null };

export function parseObdResponse(detail: unknown): ObdRawResponse | null {
  const data = parseJsonObject(detail);
  if (!data) return null;
  if (typeof data.id !== "string" || typeof data.ok !== "boolean") return null;
  return {
    id: data.id,
    ok: data.ok,
    data: typeof data.data === "string" ? data.data : null,
    error: typeof data.error === "string" ? data.error : null,
  };
}

// ---------------------------------------------------------------------------
// ELM327 response parsing
// ---------------------------------------------------------------------------

export type PidParseStatus = "ok" | "no_data" | "error" | "invalid";
export type PidParseResult = { status: PidParseStatus; bytes: number[] | null; message: string; raw: string };

export function normalizeElm(raw: string): string {
  return (raw ?? "").toUpperCase().replace(/>/g, " ").replace(/\s+/g, " ").trim();
}

function hexTokens(text: string): string {
  return text
    .split(" ")
    .filter(token => /^[0-9A-F]+$/.test(token))
    .join("");
}

function elmErrorStatus(text: string): "no_data" | "error" | null {
  if (text.includes("NO DATA")) return "no_data";
  if (
    text.includes("UNABLE TO CONNECT") ||
    text.includes("BUS INIT") ||
    text.includes("CAN ERROR") ||
    text.includes("BUS ERROR") ||
    text.includes("STOPPED") ||
    text.includes("ERROR") ||
    text.includes("?")
  ) {
    return "error";
  }
  return null;
}

/** Parses one Mode 01 PID response. Returns raw data bytes only when valid. */
export function parseObdPidResponse(raw: string, pid: number, expectedBytes: number): PidParseResult {
  const text = normalizeElm(raw);
  const error = elmErrorStatus(text);
  if (error) {
    return {
      status: error,
      bytes: null,
      message: error === "no_data" ? "No data from ECU" : "Adapter or ECU error",
      raw,
    };
  }
  const hex = hexTokens(text);
  const prefix = "41" + pid.toString(16).toUpperCase().padStart(2, "0");
  const index = hex.indexOf(prefix);
  if (index < 0) {
    return { status: "invalid", bytes: null, message: "Response does not contain the requested PID", raw };
  }
  const payload = hex.slice(index + prefix.length);
  if (payload.length < expectedBytes * 2) {
    return { status: "invalid", bytes: null, message: "ECU response is too short", raw };
  }
  const bytes: number[] = [];
  for (let i = 0; i < expectedBytes; i++) {
    bytes.push(parseInt(payload.slice(i * 2, i * 2 + 2), 16));
  }
  return { status: "ok", bytes, message: "", raw };
}

/** Decodes the 4 data bytes of PID 00/20/40/60 into a list of supported PIDs. */
export function parseSupportedPids(basePid: number, raw: string): PidParseResult & { pids: number[] } {
  const parsed = parseObdPidResponse(raw, basePid, 4);
  if (parsed.status !== "ok" || !parsed.bytes) return { ...parsed, pids: [] };
  const pids: number[] = [];
  for (let i = 0; i < 32; i++) {
    const byte = parsed.bytes[Math.floor(i / 8)];
    const bit = (byte >> (7 - (i % 8))) & 1;
    if (bit) pids.push(basePid + 1 + i);
  }
  return { ...parsed, pids };
}

/** Converts valid PID bytes to physical values. Returns null only when invalid. */
export function decodePidValue(pid: number, bytes: number[] | null): number | null {
  if (!bytes) return null;
  switch (pid) {
    case OBD_PIDS.RPM: {
      if (bytes.length < 2) return null;
      const rpm = (bytes[0] * 256 + bytes[1]) / 4;
      return Math.round(rpm);
    }
    case OBD_PIDS.SPEED: {
      if (bytes.length < 1) return null;
      return bytes[0] >= 0 && bytes[0] <= 255 ? bytes[0] : null;
    }
    case OBD_PIDS.COOLANT: {
      if (bytes.length < 1) return null;
      return bytes[0] - 40;
    }
    case OBD_PIDS.FUEL_LEVEL: {
      if (bytes.length < 1) return null;
      return Math.round((bytes[0] * 100 / 255) * 10) / 10;
    }
    case OBD_PIDS.FUEL_RATE: {
      if (bytes.length < 2) return null;
      return Math.round(((bytes[0] * 256 + bytes[1]) / 20) * 100) / 100;
    }
    default:
      return null;
  }
}

const OBD_PROTOCOLS: Record<string, string> = {
  "0": "Auto",
  "1": "SAE J1850 PWM",
  "2": "SAE J1850 VPW",
  "3": "ISO 9141-2",
  "4": "ISO 14230-4 KWP (5 baud)",
  "5": "ISO 14230-4 KWP (fast)",
  "6": "ISO 15765-4 CAN (11 bit, 500 kbps)",
  "7": "ISO 15765-4 CAN (29 bit, 500 kbps)",
  "8": "ISO 15765-4 CAN (11 bit, 250 kbps)",
  "9": "ISO 15765-4 CAN (29 bit, 250 kbps)",
  A: "SAE J1939 CAN (29 bit, 250 kbps)",
  B: "User CAN (11 bit, 125 kbps)",
  C: "User CAN (11 bit, 50 kbps)",
};

export function describeProtocol(raw: string | null): string | null {
  if (!raw) return null;
  const tokens = normalizeElm(raw).split(" ").filter(Boolean);
  // Ignore the echoed command (ATDPN) and pick the protocol token, e.g. "A6" or "6".
  const token = [...tokens].reverse().find(t => /^A?[0-9A-C]$/.test(t));
  if (!token) return null;
  const auto = token.startsWith("A");
  const code = auto ? token.slice(1) : token;
  const name = OBD_PROTOCOLS[code] ?? `protocol ${code}`;
  return auto ? `Auto · ${name}` : name;
}

function extractAdapterId(raw: string): string | null {
  for (const line of (raw ?? "").split(/[\r\n]+/)) {
    const text = line.replace(/>/g, "").trim();
    if (!text) continue;
    if (/^ATZ$/i.test(text) || /^OK$/i.test(text)) continue;
    if (/ELM|OBD|STN|V\d/i.test(text)) return text.slice(0, 60);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Diagnostic trouble codes (Mode 03 and Mode 04)
// ---------------------------------------------------------------------------

export type DtcEntry = { code: string; description: string };

const DTC_DESCRIPTIONS: Record<string, string> = {
  P0100: "Mass or volume air flow circuit malfunction",
  P0101: "Mass or volume air flow circuit range/performance",
  P0102: "Mass or volume air flow circuit low input",
  P0103: "Mass or volume air flow circuit high input",
  P0106: "Manifold absolute pressure/barometric pressure circuit range/performance",
  P0107: "Manifold absolute pressure/barometric pressure circuit low input",
  P0108: "Manifold absolute pressure/barometric pressure circuit high input",
  P0110: "Intake air temperature sensor circuit malfunction",
  P0113: "Intake air temperature sensor circuit high input",
  P0115: "Engine coolant temperature circuit malfunction",
  P0116: "Engine coolant temperature circuit range/performance",
  P0117: "Engine coolant temperature circuit low input",
  P0118: "Engine coolant temperature circuit high input",
  P0120: "Throttle/pedal position sensor/switch A circuit malfunction",
  P0121: "Throttle/pedal position sensor/switch A circuit range/performance",
  P0122: "Throttle/pedal position sensor/switch A circuit low input",
  P0123: "Throttle/pedal position sensor/switch A circuit high input",
  P0130: "Oxygen sensor circuit malfunction (bank 1, sensor 1)",
  P0131: "Oxygen sensor circuit low voltage (bank 1, sensor 1)",
  P0132: "Oxygen sensor circuit high voltage (bank 1, sensor 1)",
  P0133: "Oxygen sensor circuit slow response (bank 1, sensor 1)",
  P0134: "Oxygen sensor circuit no activity detected (bank 1, sensor 1)",
  P0135: "Oxygen sensor heater circuit malfunction (bank 1, sensor 1)",
  P0136: "Oxygen sensor circuit malfunction (bank 1, sensor 2)",
  P0141: "Oxygen sensor heater circuit malfunction (bank 1, sensor 2)",
  P0171: "System too lean (bank 1)",
  P0172: "System too rich (bank 1)",
  P0174: "System too lean (bank 2)",
  P0175: "System too rich (bank 2)",
  P0200: "Injector circuit malfunction",
  P0217: "Engine over temperature condition",
  P0300: "Random or multiple cylinder misfire detected",
  P0301: "Cylinder 1 misfire detected",
  P0302: "Cylinder 2 misfire detected",
  P0303: "Cylinder 3 misfire detected",
  P0304: "Cylinder 4 misfire detected",
  P0325: "Knock sensor circuit malfunction (bank 1)",
  P0335: "Crankshaft position sensor A circuit malfunction",
  P0340: "Camshaft position sensor A circuit malfunction",
  P0401: "Exhaust gas recirculation flow insufficient detected",
  P0402: "Exhaust gas recirculation flow excessive detected",
  P0420: "Catalyst system efficiency below threshold (bank 1)",
  P0430: "Catalyst system efficiency below threshold (bank 2)",
  P0440: "Evaporative emission system malfunction",
  P0442: "Evaporative emission system small leak detected",
  P0446: "Evaporative emission system vent control circuit malfunction",
  P0455: "Evaporative emission system large leak detected",
  P0500: "Vehicle speed sensor A malfunction",
  P0501: "Vehicle speed sensor A range/performance",
  P0505: "Idle air control system malfunction",
  P0562: "System voltage low",
  P0563: "System voltage high",
  P0600: "Serial communication link malfunction",
  P0700: "Transmission control system malfunction",
  U0100: "Lost communication with ECM/PCM A",
};

export function describeDtc(code: string): string {
  return DTC_DESCRIPTIONS[code] ?? "Manufacturer-specific or unknown code";
}

export type DtcReadResult = { status: "ok" | "none" | "error" | "invalid"; codes: string[]; message: string };

/** Parses a Mode 03 response into standard DTC strings such as P0133. */
export function parseDtcResponse(raw: string): DtcReadResult {
  const text = normalizeElm(raw);
  const error = elmErrorStatus(text);
  if (error === "no_data") return { status: "none", codes: [], message: "No stored diagnostic trouble codes." };
  if (error === "error") return { status: "error", codes: [], message: "ECU did not return diagnostic codes." };
  const hex = hexTokens(text);
  const prefixIndex = hex.indexOf("43");
  if (prefixIndex < 0) return { status: "invalid", codes: [], message: "Invalid diagnostic code response." };
  const payload = hex.slice(prefixIndex + 2);
  if (payload.length % 4 !== 0) return { status: "invalid", codes: [], message: "Truncated diagnostic code response." };
  const codes: string[] = [];
  for (let i = 0; i + 4 <= payload.length; i += 4) {
    const pair = payload.slice(i, i + 4);
    if (pair === "0000") continue;
    const b1 = parseInt(pair.slice(0, 2), 16);
    const b2 = parseInt(pair.slice(2, 4), 16);
    const letter = "PCBU"[(b1 >> 6) & 0x3];
    const digit = (b1 >> 4) & 0x3;
    const code = `${letter}${digit}${(b1 & 0x0f).toString(16).toUpperCase()}${b2.toString(16).toUpperCase().padStart(2, "0")}`;
    codes.push(code);
  }
  return codes.length > 0
    ? { status: "ok", codes, message: `${codes.length} stored code${codes.length === 1 ? "" : "s"} found.` }
    : { status: "none", codes: [], message: "No stored diagnostic trouble codes." };
}

export function parseClearDtcResponse(raw: string): { ok: boolean; message: string } {
  const text = normalizeElm(raw);
  const error = elmErrorStatus(text);
  if (error) {
    return { ok: false, message: error === "no_data" ? "ECU did not confirm clearing codes." : "ECU refused the clear command." };
  }
  return hexTokens(text).includes("44")
    ? { ok: true, message: "Diagnostic trouble codes cleared." }
    : { ok: false, message: "Unexpected response to the clear command." };
}

// ---------------------------------------------------------------------------
// Transport abstraction
// ---------------------------------------------------------------------------

export interface ObdTransport {
  readonly kind: ObdTransportKind;
  connect(timeoutMs?: number): Promise<void>;
  send(command: string, timeoutMs?: number): Promise<string>;
  disconnect(): void;
  onDisconnected(handler: (message: string) => void): () => void;
}

export type ObdTransportFactory = (kind: ObdTransportKind, address: string) => ObdTransport;

type PendingSend = {
  resolve: (data: string) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

/** Transport backed by the native KittaNative Bluetooth bridge. */
export class NativeObdTransport implements ObdTransport {
  private connectPending: { resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null;
  private pending = new Map<string, PendingSend>();
  private disconnectHandlers = new Set<(message: string) => void>();
  private offConnection: () => void;
  private offResponse: () => void;
  private seq = 0;

  constructor(private bridge: KittaNativeBridge, public readonly kind: ObdTransportKind, private address: string) {
    this.offConnection = onNativeEvent("obdConnection", parseObdConnection, event => this.handleConnection(event));
    this.offResponse = onNativeEvent("obdResponse", parseObdResponse, response => this.handleResponse(response));
  }

  connect(timeoutMs: number = CONNECT_TIMEOUT_MS): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.connectPending) {
          this.connectPending = null;
          try { this.bridge.obdDisconnect(); } catch { /* ignore */ }
          reject(new Error("Connection timed out."));
        }
      }, timeoutMs);
      this.connectPending = { resolve, reject, timer };
      try {
        this.bridge.obdConnect(this.address, this.kind);
      } catch {
        clearTimeout(timer);
        this.connectPending = null;
        reject(new Error("Native Bluetooth bridge failed."));
      }
    });
  }

  private handleConnection(event: ObdConnectionEvent): void {
    if (event.address && event.address !== this.address) return;
    if (this.connectPending) {
      if (event.state === "connected") {
        this.settleConnect();
        return;
      }
      if (event.state === "error" || event.state === "disconnected") {
        const message = event.message || "Connection failed.";
        this.failPending(message);
        try { this.bridge.obdDisconnect(); } catch { /* ignore */ }
        this.rejectConnect(new Error(message));
        return;
      }
      return;
    }
    if (event.state === "disconnected" || event.state === "error") {
      const message = event.message || "Adapter disconnected.";
      this.failPending(message);
      for (const handler of [...this.disconnectHandlers]) handler(message);
    }
  }

  private settleConnect(): void {
    const pending = this.connectPending;
    this.connectPending = null;
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.resolve();
  }

  private rejectConnect(error: Error): void {
    const pending = this.connectPending;
    this.connectPending = null;
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.reject(error);
  }

  private handleResponse(response: ObdRawResponse): void {
    const pending = this.pending.get(response.id);
    if (!pending) return;
    this.pending.delete(response.id);
    clearTimeout(pending.timer);
    if (response.ok) pending.resolve(response.data ?? "");
    else pending.reject(new Error(response.error || "No response from adapter."));
  }

  send(command: string, timeoutMs: number = COMMAND_TIMEOUT_MS): Promise<string> {
    return new Promise((resolve, reject) => {
      const id = String(++this.seq);
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Adapter response timed out."));
      }, timeoutMs + 1000);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.bridge.obdSend(command, id);
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error("Native Bluetooth bridge failed."));
      }
    });
  }

  onDisconnected(handler: (message: string) => void): () => void {
    this.disconnectHandlers.add(handler);
    return () => { this.disconnectHandlers.delete(handler); };
  }

  private failPending(message: string): void {
    for (const [id, pending] of [...this.pending]) {
      this.pending.delete(id);
      clearTimeout(pending.timer);
      pending.reject(new Error(message));
    }
  }

  disconnect(): void {
    if (this.connectPending) {
      const pending = this.connectPending;
      this.connectPending = null;
      clearTimeout(pending.timer);
      pending.reject(new Error("Connection cancelled."));
    }
    this.failPending("Adapter disconnected.");
    try { this.bridge.obdDisconnect(); } catch { /* ignore */ }
    this.offConnection();
    this.offResponse();
    this.disconnectHandlers.clear();
  }
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export type ObdConnectionState = "idle" | "connecting" | "initializing" | "connected" | "reconnecting" | "disconnected" | "error";
export type ObdEcuStatus = "unknown" | "ok" | "no_response" | "error";

export type ObdEngineStatus = {
  state: ObdConnectionState;
  transport: ObdTransportKind | null;
  adapterAddress: string | null;
  adapterName: string | null;
  message: string;
  adapterId: string | null;
  protocol: string | null;
  ecuStatus: ObdEcuStatus;
  supportedPids: number[];
  lastResponseAt: number | null;
  error: string | null;
  reconnectAttempt: number;
  dtcCodes: DtcEntry[];
  dtcMessage: string;
};

export function createInitialObdStatus(): ObdEngineStatus {
  return {
    state: "idle",
    transport: null,
    adapterAddress: null,
    adapterName: null,
    message: "",
    adapterId: null,
    protocol: null,
    ecuStatus: "unknown",
    supportedPids: [],
    lastResponseAt: null,
    error: null,
    reconnectAttempt: 0,
    dtcCodes: [],
    dtcMessage: "",
  };
}

export type ObdEngineOptions = {
  createTransport: ObdTransportFactory;
  now?: () => number;
  autoReconnect?: boolean;
  manualPolling?: boolean;
  pollIntervalMs?: number;
  commandTimeoutMs?: number;
  reconnectDelaysMs?: readonly number[];
  onChange?: (status: ObdEngineStatus) => void;
  onTelemetry?: (telemetry: ObdTelemetry) => void;
};

type TelemetryValues = {
  rpm: number | null;
  speedKmh: number | null;
  coolantC: number | null;
  fuelLevelPct: number | null;
  fuelRateLph: number | null;
};

const emptyValues = (): TelemetryValues => ({
  rpm: null, speedKmh: null, coolantC: null, fuelLevelPct: null, fuelRateLph: null,
});

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function pidCommand(pid: number): string {
  return "01" + pid.toString(16).toUpperCase().padStart(2, "0");
}

export class ObdEngine {
  private readonly createTransport: ObdTransportFactory;
  private readonly now: () => number;
  private readonly autoReconnect: boolean;
  private readonly manualPolling: boolean;
  private readonly pollIntervalMs: number;
  private readonly commandTimeoutMs: number;
  private readonly reconnectDelaysMs: readonly number[];
  private readonly onChange?: (status: ObdEngineStatus) => void;
  private readonly onTelemetry?: (telemetry: ObdTelemetry) => void;

  private status: ObdEngineStatus = createInitialObdStatus();
  private selected: ObdAdapterInfo | null = null;
  private transport: ObdTransport | null = null;
  private offDisconnect: (() => void) | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private manualDisconnect = false;
  private disposed = false;
  private sendQueue: Promise<unknown> = Promise.resolve();
  private consecutiveEmptyCycles = 0;

  private tripKm = 0;
  private fuelUsedL = 0;
  private lastIntegrateAt: number | null = null;
  private lastSpeed: number | null = null;
  private lastFuelRate: number | null = null;

  constructor(options: ObdEngineOptions) {
    this.createTransport = options.createTransport;
    this.now = options.now ?? (() => Date.now());
    this.autoReconnect = options.autoReconnect !== false;
    this.manualPolling = options.manualPolling === true;
    this.pollIntervalMs = options.pollIntervalMs ?? POLL_INTERVAL_MS;
    this.commandTimeoutMs = options.commandTimeoutMs ?? COMMAND_TIMEOUT_MS;
    this.reconnectDelaysMs = options.reconnectDelaysMs ?? RECONNECT_DELAYS_MS;
    this.onChange = options.onChange;
    this.onTelemetry = options.onTelemetry;
  }

  getStatus(): ObdEngineStatus {
    return {
      ...this.status,
      supportedPids: [...this.status.supportedPids],
      dtcCodes: this.status.dtcCodes.map(entry => ({ ...entry })),
    };
  }

  getSelectedAdapter(): ObdAdapterInfo | null {
    return this.selected ? { ...this.selected } : null;
  }

  private update(patch: Partial<ObdEngineStatus>): void {
    this.status = { ...this.status, ...patch };
    this.onChange?.(this.getStatus());
  }

  private isStale(now: number): boolean {
    const at = this.status.lastResponseAt;
    return at === null || now - at > OBD_STALE_MS;
  }

  /** Public helper for the UI to read the stale flag with the engine clock. */
  isTelemetryStale(): boolean {
    return this.isStale(this.now());
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.sendQueue.then(task, task);
    this.sendQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  private sendCommand(command: string, timeoutMs: number = this.commandTimeoutMs): Promise<string> {
    const active = this.transport;
    if (!active) return Promise.reject(new Error("Adapter is not connected."));
    return this.enqueue(() => active.send(command, timeoutMs));
  }

  private clearPollTimer(): void {
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  /** Releases the current transport without touching the reconnect loop. */
  private stopTransport(): void {
    this.clearPollTimer();
    if (this.offDisconnect) {
      this.offDisconnect();
      this.offDisconnect = null;
    }
    const active = this.transport;
    this.transport = null;
    if (active) {
      try { active.disconnect(); } catch { /* ignore */ }
    }
  }

  /** Connects to a user-selected adapter. Duplicate requests are ignored. */
  async connect(adapter: ObdAdapterInfo): Promise<void> {
    if (this.disposed) return;
    this.selected = { ...adapter };
    this.manualDisconnect = false;
    this.clearReconnectTimer();
    const state = this.status.state;
    if (
      (state === "connecting" || state === "initializing" || state === "connected" || state === "reconnecting") &&
      this.status.adapterAddress === adapter.address &&
      this.status.transport === adapter.transport
    ) {
      return;
    }
    if (this.transport !== null) this.stopTransport();
    this.reconnectAttempt = 0;
    await this.openSelected(adapter, false);
  }

  /** Reconnects to the last selected adapter now. */
  reconnect(): Promise<void> {
    if (this.disposed || !this.selected) return Promise.resolve();
    this.manualDisconnect = false;
    this.clearReconnectTimer();
    this.stopTransport();
    this.reconnectAttempt = 0;
    return this.openSelected({ ...this.selected }, false);
  }

  /** User-initiated disconnect. Stops automatic reconnect. */
  disconnect(): void {
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    this.stopTransport();
    this.consecutiveEmptyCycles = 0;
    this.update({
      state: "disconnected",
      message: "Disconnected.",
      error: null,
      ecuStatus: "unknown",
      dtcMessage: "",
    });
  }

  /** Stops everything and releases Bluetooth resources. */
  dispose(): void {
    this.disposed = true;
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    this.stopTransport();
  }

  resetTrip(): void {
    this.tripKm = 0;
    this.fuelUsedL = 0;
    this.lastIntegrateAt = this.now();
    this.lastSpeed = null;
    this.lastFuelRate = null;
  }

  private scheduleReconnect(reason: string): void {
    if (this.disposed || this.manualDisconnect || !this.selected) return;
    if (!this.autoReconnect) {
      this.stopTransport();
      this.update({ state: "error", message: reason, error: reason, ecuStatus: "unknown" });
      return;
    }
    this.stopTransport();
    const delay = this.reconnectDelaysMs[Math.min(this.reconnectAttempt, this.reconnectDelaysMs.length - 1)];
    this.reconnectAttempt += 1;
    this.update({
      state: "reconnecting",
      message: `${reason} Reconnecting in ${Math.round(delay / 1000)} s (attempt ${this.reconnectAttempt})…`,
      error: reason,
      reconnectAttempt: this.reconnectAttempt,
    });
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.disposed || this.manualDisconnect || !this.selected) return;
      void this.openSelected({ ...this.selected }, true);
    }, delay);
  }

  private handleTransportLost(reason: string): void {
    if (this.disposed || this.manualDisconnect) return;
    if (this.transport === null && this.status.state !== "connected" && this.status.state !== "initializing") return;
    this.update({ ecuStatus: "unknown" });
    this.scheduleReconnect(reason);
  }

  private async openSelected(adapter: ObdAdapterInfo, reconnecting: boolean): Promise<void> {
    this.update({
      state: reconnecting ? "reconnecting" : "connecting",
      transport: adapter.transport,
      adapterAddress: adapter.address,
      adapterName: adapter.name,
      message: reconnecting ? `Reconnecting to ${adapter.name}…` : `Connecting to ${adapter.name}…`,
      error: null,
      reconnectAttempt: reconnecting ? this.reconnectAttempt : 0,
      ...(reconnecting
        ? {}
        : {
            adapterId: null,
            protocol: null,
            ecuStatus: "unknown" as const,
            supportedPids: [],
            lastResponseAt: null,
            dtcCodes: [],
            dtcMessage: "",
          }),
    });
    const transport = this.createTransport(adapter.transport, adapter.address);
    this.transport = transport;
    this.offDisconnect = transport.onDisconnected(message => {
      if (this.transport !== transport) return;
      this.handleTransportLost(message || "Adapter disconnected.");
    });
    try {
      await transport.connect(CONNECT_TIMEOUT_MS);
    } catch (error) {
      if (this.transport !== transport || this.disposed) return;
      const message = errorMessage(error, "Connection failed.");
      if (reconnecting) this.scheduleReconnect(message);
      else {
        this.stopTransport();
        this.update({ state: "error", message, error: message, ecuStatus: "unknown" });
      }
      return;
    }
    if (this.transport !== transport || this.disposed) return;
    this.update({ state: "initializing", message: "Initializing ELM327…" });
    const init = await this.initialize(transport);
    if (this.transport !== transport || this.disposed) return;
    if (!init.ok) {
      if (this.autoReconnect && !this.manualDisconnect) {
        this.scheduleReconnect(init.message);
      } else {
        this.stopTransport();
        this.update({ state: "error", message: init.message, error: init.message, ecuStatus: "no_response" });
      }
      return;
    }
    this.reconnectAttempt = 0;
    this.consecutiveEmptyCycles = 0;
    this.update({
      state: "connected",
      adapterId: init.adapterId,
      protocol: init.protocol,
      ecuStatus: "ok",
      supportedPids: init.supportedPids,
      error: null,
      reconnectAttempt: 0,
      message: `Connected · ECU responding${init.protocol ? ` · ${init.protocol}` : ""}`,
    });
    if (!this.manualPolling) this.schedulePoll(0);
  }

  private async initialize(transport: ObdTransport): Promise<{
    ok: boolean;
    message: string;
    adapterId: string | null;
    protocol: string | null;
    supportedPids: number[];
  }> {
    const send = (command: string, timeoutMs: number): Promise<string | null> =>
      this.enqueue(() => transport.send(command, timeoutMs)).catch(() => null);

    let reset: string | null = null;
    for (let attempt = 0; attempt < 2 && reset === null; attempt++) {
      reset = await send("ATZ", 4000);
    }
    if (this.transport !== transport) {
      return { ok: false, message: "Connection changed.", adapterId: null, protocol: null, supportedPids: [] };
    }
    if (reset === null) {
      return {
        ok: false,
        message: "Adapter did not respond to reset (ATZ). Check adapter power and pairing.",
        adapterId: null,
        protocol: null,
        supportedPids: [],
      };
    }
    const adapterId = extractAdapterId(reset);
    // Clone adapters differ. A rejected setup command ("?") is tolerated; the
    // parser normalizes spaces/lines even when a setting is not supported.
    for (const command of ["ATE0", "ATL0", "ATS0", "ATH0", "ATSP0"]) {
      await send(command, 1500);
      if (this.transport !== transport) {
        return { ok: false, message: "Connection changed.", adapterId, protocol: null, supportedPids: [] };
      }
    }
    const protocol = describeProtocol(await send("ATDPN", 1500));
    const supported = new Set<number>();
    const firstRaw = await send("0100", 3000);
    const first = parseSupportedPids(0x00, firstRaw ?? "");
    if (first.status !== "ok") {
      const text = normalizeElm(firstRaw ?? "");
      const notConnected = text.includes("UNABLE TO CONNECT") || text.includes("BUS INIT") || text.includes("CAN ERROR");
      return {
        ok: false,
        message: notConnected
          ? "ECU did not respond. Turn the ignition on and check the adapter."
          : firstRaw === null
            ? "Adapter did not answer the ECU check. Check the adapter connection."
            : "No valid ECU response. Check ignition and adapter protocol.",
        adapterId,
        protocol,
        supportedPids: [],
      };
    }
    first.pids.forEach(pid => supported.add(pid));
    for (const nextBase of [0x20, 0x40, 0x60]) {
      if (!supported.has(nextBase)) break;
      const raw = await send(pidCommand(nextBase), 2500);
      const parsed = parseSupportedPids(nextBase, raw ?? "");
      if (parsed.status === "ok") parsed.pids.forEach(pid => supported.add(pid));
    }
    return { ok: true, message: "", adapterId, protocol, supportedPids: [...supported].sort((a, b) => a - b) };
  }

  private schedulePoll(delayMs: number): void {
    if (this.disposed || this.manualPolling || this.status.state !== "connected") return;
    this.clearPollTimer();
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      if (this.disposed || this.status.state !== "connected") return;
      void this.pollOnce().then(() => {
        if (!this.disposed && this.status.state === "connected") this.schedulePoll(this.pollIntervalMs);
      });
    }, delayMs);
  }

  /** Polls the supported PIDs once and emits a new telemetry sample. */
  async pollOnce(): Promise<ObdTelemetry | null> {
    if (this.status.state !== "connected" || this.transport === null) return null;
    const now = this.now();
    const supported = this.status.supportedPids;
    const transport = this.transport;
    const next = emptyValues();
    let transportLost = false;

    const readPid = async (pid: number, expectedBytes: number): Promise<number | null> => {
      if (!supported.includes(pid)) return null;
      let raw: string;
      try {
        raw = await this.sendCommand(pidCommand(pid), this.commandTimeoutMs);
      } catch (error) {
        const message = errorMessage(error, "");
        if (/not connected|disconnected|closed|rejected/i.test(message)) transportLost = true;
        return null;
      }
      const parsed = parseObdPidResponse(raw, pid, expectedBytes);
      if (parsed.status !== "ok" || !parsed.bytes) return null;
      return decodePidValue(pid, parsed.bytes);
    };

    next.rpm = await readPid(OBD_PIDS.RPM, 2);
    next.speedKmh = await readPid(OBD_PIDS.SPEED, 1);
    next.coolantC = await readPid(OBD_PIDS.COOLANT, 1);
    next.fuelLevelPct = await readPid(OBD_PIDS.FUEL_LEVEL, 1);
    next.fuelRateLph = await readPid(OBD_PIDS.FUEL_RATE, 2);

    if (this.transport !== transport || this.disposed) return null;
    if (transportLost) {
      this.handleTransportLost("Adapter connection was lost.");
      return null;
    }

    const receivedAny = [next.rpm, next.speedKmh, next.coolantC, next.fuelLevelPct, next.fuelRateLph]
      .some(value => value !== null);

    if (!receivedAny) {
      this.consecutiveEmptyCycles += 1;
      this.update({ ecuStatus: "no_response", message: "No valid ECU response. Check ignition and adapter." });
      if (this.consecutiveEmptyCycles >= 3) {
        this.consecutiveEmptyCycles = 0;
        if (this.autoReconnect) this.scheduleReconnect("ECU stopped responding.");
        else this.update({ state: "error", error: "ECU stopped responding." });
      }
      return null;
    }

    this.consecutiveEmptyCycles = 0;
    const elapsedMs = this.lastIntegrateAt === null ? 0 : now - this.lastIntegrateAt;
    if (elapsedMs > 0 && elapsedMs <= 60000) {
      const hours = elapsedMs / 3600000;
      if (this.lastSpeed !== null) this.tripKm += this.lastSpeed * hours;
      if (this.lastFuelRate !== null) this.fuelUsedL += this.lastFuelRate * hours;
    }
    this.lastIntegrateAt = now;
    this.lastSpeed = next.speedKmh;
    this.lastFuelRate = next.fuelRateLph;

    const speedSupported = supported.includes(OBD_PIDS.SPEED);
    const fuelRateSupported = supported.includes(OBD_PIDS.FUEL_RATE);
    const tripKm = speedSupported ? Math.round(this.tripKm * 1000) / 1000 : null;
    const avg = speedSupported && fuelRateSupported && this.fuelUsedL > 0.02 && this.tripKm > 0.01
      ? Math.round((this.tripKm / this.fuelUsedL) * 100) / 100
      : null;
    const range = next.fuelLevelPct !== null && avg !== null && avg > 0
      ? Math.round((next.fuelLevelPct / 100) * TANK_CAPACITY_L * avg * 10) / 10
      : null;

    const telemetry: ObdTelemetry = {
      rpm: next.rpm,
      speedKmh: next.speedKmh,
      coolantC: next.coolantC,
      fuelLevelPct: next.fuelLevelPct,
      fuelRateLph: next.fuelRateLph,
      tripKm,
      avgMileageKml: avg,
      rangeKm: range,
      timestamp: now,
    };
    this.update({ lastResponseAt: now, ecuStatus: "ok", error: null, message: `Connected · ECU responding${this.status.protocol ? ` · ${this.status.protocol}` : ""}` });
    this.onTelemetry?.(telemetry);
    return telemetry;
  }

  /** Reads stored diagnostic trouble codes (Mode 03). */
  async readDtcs(): Promise<DtcEntry[]> {
    if (this.status.state !== "connected" || this.transport === null) {
      this.update({ dtcMessage: "Connect an adapter first." });
      return [];
    }
    this.clearPollTimer();
    try {
      const raw = await this.sendCommand("03", 5000);
      const parsed = parseDtcResponse(raw);
      if (parsed.status === "error" || parsed.status === "invalid") {
        this.update({ dtcMessage: parsed.message || "Could not read diagnostic trouble codes." });
        return this.getStatus().dtcCodes;
      }
      const entries = parsed.codes.map(code => ({ code, description: describeDtc(code) }));
      this.update({ dtcCodes: entries, dtcMessage: parsed.message });
      return entries;
    } catch (error) {
      const message = errorMessage(error, "Could not read diagnostic trouble codes.");
      this.update({ dtcMessage: message });
      if (/disconnected|not connected|closed/i.test(message)) this.handleTransportLost(message);
      return this.getStatus().dtcCodes;
    } finally {
      if (this.status.state === "connected" && !this.manualPolling) this.schedulePoll(this.pollIntervalMs);
    }
  }

  /** Clears stored codes and freeze-frame data (Mode 04). Call only after user confirmation. */
  async clearDtcs(): Promise<boolean> {
    if (this.status.state !== "connected" || this.transport === null) {
      this.update({ dtcMessage: "Connect an adapter first." });
      return false;
    }
    this.clearPollTimer();
    try {
      const raw = await this.sendCommand("04", 5000);
      const parsed = parseClearDtcResponse(raw);
      if (parsed.ok) {
        this.update({ dtcCodes: [], dtcMessage: parsed.message });
        return true;
      }
      this.update({ dtcMessage: parsed.message });
      return false;
    } catch (error) {
      const message = errorMessage(error, "Could not clear diagnostic trouble codes.");
      this.update({ dtcMessage: message });
      if (/disconnected|not connected|closed/i.test(message)) this.handleTransportLost(message);
      return false;
    } finally {
      if (this.status.state === "connected" && !this.manualPolling) this.schedulePoll(this.pollIntervalMs);
    }
  }
}
