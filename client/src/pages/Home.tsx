import { useEffect, useRef, useState } from "react";
import {
  Bluetooth, CarFront, CloudSun, Gauge, Grid3X3, Globe, House, MapPin,
  Music2, Navigation, Phone, Radio, RefreshCw, Search, Settings, Wifi, Youtube,
  ChevronRight, Play, X, Signal, LocateFixed, RotateCcw,
} from "lucide-react";
import "./KittaCarDeck.css";
import {
  getKittaNative, hasNativeGps, onNativeEvent, parseGpsUpdate,
  parseStatusDetail, interpretGpsStatus, selectTelemetry, haversineMeters,
  isTelemetryFresh, GPS_MAX_ACCURACY_METERS,
  type GpsState, type GpsUpdate, type ObdTelemetry,
} from "@/lib/kittaNative";
import {
  ObdEngine, NativeObdTransport, createInitialObdStatus, parseObdAdapterList, parseObdDevice,
  parseObdScan, describeSupportedPids,
  type ObdAdapterInfo, type ObdEngineStatus, type ObdTransportKind,
} from "@/lib/obd";
import {
  buildGoogleMapsUrl, buildMapplsUrl, parseNavigationAvailability, parseNavigationLaunchResult,
  type NavigationAppId, type NavigationAvailability,
} from "@/lib/navigation";
import {
  trySaveTrip, tryAddFuelEntry, tryAddMaintenanceReminder,
  type TripRecord, type FuelEntry, type MaintenanceItem,
} from "@/lib/vehicleFeatures";
import {
  parseInstalledApps, filterInstalledApps, findAppByKeywords, parseAppLaunchResult,
  type InstalledApp,
} from "@/lib/apps";
import { resolveAddressInput } from "@/lib/browser";
import { parseBrowserEngineInfo, type BrowserEngineInfo } from "@/lib/browserEngine";

type Screen = "Home" | "Navi" | "Apps" | "Settings";
type DockAction = "Navi" | "Music" | "Radio" | "Bluetooth" | "Phone" | "YouTube" | "Browser" | "Apps";
type SpeedUnit = "kmh" | "mph";
type Theme = "dark" | "light";
type Background = "sunset" | "night" | "day";
type Vehicle = "dzire" | "swift" | "creta" | "nexon" | "baleno" | "brezza" | "i20" | "carens" | "xuv700" | "punch" | "innova" | "hatchback" | "sedan" | "suv";
const backgroundImages: Record<Background, string> = {
  sunset: "/assets/swift-dzire-dashboard.png",
  night: "/assets/dashboard-night.jpg",
  day: "/assets/dashboard-day.jpg",
};
const vehicles: { id: Vehicle; name: string; shortName: string; image: string }[] = [
  { id: "dzire", name: "Maruti Swift Dzire", shortName: "SWIFT DZIRE", image: "/assets/vehicles/vehicle-dzire.png" },
  { id: "swift", name: "Maruti Swift", shortName: "SWIFT", image: "/assets/vehicles/vehicle-swift.png" },
  { id: "creta", name: "Hyundai Creta", shortName: "CRETA", image: "/assets/vehicles/vehicle-creta.png" },
  { id: "nexon", name: "Tata Nexon", shortName: "NEXON", image: "/assets/vehicles/vehicle-nexon.png" },
  { id: "baleno", name: "Maruti Baleno", shortName: "BALENO", image: "/assets/vehicles/vehicle-baleno.png" },
  { id: "brezza", name: "Maruti Brezza", shortName: "BREZZA", image: "/assets/vehicles/vehicle-brezza.png" },
  { id: "i20", name: "Hyundai i20", shortName: "i20", image: "/assets/vehicles/vehicle-i20.png" },
  { id: "carens", name: "Kia Carens", shortName: "CARENS", image: "/assets/vehicles/vehicle-carens.png" },
  { id: "xuv700", name: "Mahindra XUV700", shortName: "XUV700", image: "/assets/vehicles/vehicle-xuv700.png" },
  { id: "punch", name: "Tata Punch", shortName: "PUNCH", image: "/assets/vehicles/vehicle-punch.png" },
  { id: "innova", name: "Toyota Innova", shortName: "INNOVA", image: "/assets/vehicles/vehicle-innova.png" },
  { id: "hatchback", name: "Hatchback", shortName: "HATCHBACK", image: "/assets/vehicles/vehicle-hatchback.png" },
  { id: "sedan", name: "Sedan", shortName: "SEDAN", image: "/assets/vehicles/vehicle-sedan.png" },
  { id: "suv", name: "SUV", shortName: "SUV", image: "/assets/vehicles/vehicle-suv.png" },
];
const vehicleById = (id: string | null): Vehicle =>
  vehicles.some(item => item.id === id) ? (id as Vehicle) : "dzire";

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
const sideItems: { label: Screen; icon: typeof House }[] = [
  { label: "Home", icon: House }, { label: "Settings", icon: Settings },
];
const dockItems: { label: DockAction; icon: typeof Navigation; color: string }[] = [
  { label: "Navi", icon: MapPin, color: "maps" }, { label: "Music", icon: Music2, color: "music" },
  { label: "Radio", icon: Radio, color: "radio" }, { label: "Bluetooth", icon: Bluetooth, color: "bluetooth" },
  { label: "Phone", icon: Phone, color: "phone" }, { label: "YouTube", icon: Youtube, color: "youtube" },
  { label: "Browser", icon: Globe, color: "browser" }, { label: "Apps", icon: Grid3X3, color: "apps" },
];
const adapterKey = (adapter: { transport: ObdTransportKind; address: string }) => `${adapter.transport}:${adapter.address}`;
function mergeAdapters(...lists: ObdAdapterInfo[][]): ObdAdapterInfo[] {
  const merged = new Map<string, ObdAdapterInfo>();
  for (const list of lists) {
    for (const adapter of list) {
      const key = adapterKey(adapter);
      if (!merged.has(key) || adapter.paired) merged.set(key, adapter);
    }
  }
  return [...merged.values()];
}
const transportLabel = (kind: ObdTransportKind) => (kind === "ble" ? "Bluetooth LE" : "Classic Bluetooth");
const obdStateLabel = (state: ObdEngineStatus["state"]): string => ({
  idle: "IDLE", connecting: "CONNECTING", initializing: "INITIALIZING", connected: "CONNECTED",
  reconnecting: "RECONNECTING", disconnected: "DISCONNECTED", error: "ERROR",
})[state];

export default function Home() {
  const [screen, setScreen] = useState<Screen>("Home");
  const [clock, setClock] = useState(new Date());
  const [floatSpeedKmh, setFloatSpeedKmh] = useState<number | null>(null);
  const [gpsTripKm, setGpsTripKm] = useState<number | null>(null);
  const [obd, setObd] = useState<ObdTelemetry | null>(null);
  const obdEngineRef = useRef<ObdEngine | null>(null);
  const [obdStatus, setObdStatus] = useState<ObdEngineStatus>(createInitialObdStatus());
  const [obdDevices, setObdDevices] = useState<ObdAdapterInfo[]>([]);
  const [selectedObdKey, setSelectedObdKey] = useState(() => localStorage.getItem("kittadeck-obd-adapter") || "");
  const [obdScanning, setObdScanning] = useState(false);
  const [obdScanMessage, setObdScanMessage] = useState("");
  const [obdDtcBusy, setObdDtcBusy] = useState(false);
  const [gpsCoords, setGpsCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [navApp, setNavApp] = useState<NavigationAppId>(() => (localStorage.getItem("kittadeck-nav-app") as NavigationAppId) || "googleMaps");
  const [navDestination, setNavDestination] = useState("");
  const [navAvailability, setNavAvailability] = useState<NavigationAvailability[]>([]);
  const [navStatus, setNavStatus] = useState("");
  const [navBusy, setNavBusy] = useState(false);
  const selectedObd = obdDevices.find(adapter => adapterKey(adapter) === selectedObdKey) ?? null;
  const [speedUnit, setSpeedUnit] = useState<SpeedUnit>(() => (localStorage.getItem("kittadeck-speed-unit") as SpeedUnit) || "kmh");
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem("kittadeck-theme") as Theme) || "dark");
  const [background, setBackground] = useState<Background>(() => (localStorage.getItem("kittadeck-background") as Background) || "sunset");
  const [vehicle, setVehicle] = useState<Vehicle>(() => vehicleById(localStorage.getItem("kittadeck-vehicle")));
  const [clockFormat, setClockFormat] = useState<"24h" | "12h">(() => (localStorage.getItem("kittadeck-clock-format") as "24h" | "12h") || "24h");
  const [heading, setHeading] = useState<number | null>(null);
  const [gpsState, setGpsState] = useState<GpsState>("searching");
  const [gpsMessage, setGpsMessage] = useState("Waiting for device GPS permission and fix");
  const [lastGpsSpeedAt, setLastGpsSpeedAt] = useState<number | null>(null);
  const [vehicleLightsOn, setVehicleLightsOn] = useState<boolean>(() => localStorage.getItem("kittadeck-vehicle-lights") === "true");
  const [installedApps, setInstalledApps] = useState<InstalledApp[]>([]);
  const [appsQuery, setAppsQuery] = useState("");
  const [appsLoading, setAppsLoading] = useState(false);
  const [appsMessage, setAppsMessage] = useState("");
  const [notice, setNotice] = useState<{ message: string; actionLabel?: string; action?: () => void } | null>(null);
  const [browserEngine, setBrowserEngine] = useState<BrowserEngineInfo | null>(null);
  const [tripHistory, setTripHistory] = useState<TripRecord[]>(() => loadJson("kittadeck-trip-history", []));
  const [tripStartAt, setTripStartAt] = useState<number | null>(null);
  const [lastSavedTripStart, setLastSavedTripStart] = useState<number | null>(null);
  const [tripHistoryMessage, setTripHistoryMessage] = useState("");
  const [fuelEntries, setFuelEntries] = useState<FuelEntry[]>(() => loadJson("kittadeck-fuel-log", []));
  const [fuelQuantity, setFuelQuantity] = useState("");
  const [fuelPrice, setFuelPrice] = useState("");
  const [fuelDistance, setFuelDistance] = useState("");
  const [fuelMessage, setFuelMessage] = useState("");
  const [maintenanceItems, setMaintenanceItems] = useState<MaintenanceItem[]>(() => loadJson("kittadeck-maintenance", []));
  const [maintenanceDesc, setMaintenanceDesc] = useState("");
  const [maintenanceDueDate, setMaintenanceDueDate] = useState("");
  const [maintenanceDueDistance, setMaintenanceDueDistance] = useState("");
  const [maintenanceMessage, setMaintenanceMessage] = useState("");

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // GPS: use the Android KittaNative bridge when it exists. Browser geolocation is the fallback only.
  useEffect(() => {
    const bridge = getKittaNative();
    if (hasNativeGps(bridge)) {
      let previous: GpsUpdate | null = null;
      const applyUpdate = (update: GpsUpdate) => {
        if (update.accuracyMeters !== null && update.accuracyMeters > GPS_MAX_ACCURACY_METERS) {
          setFloatSpeedKmh(null);
          setLastGpsSpeedAt(null);
          setGpsCoords(null);
          setGpsState("searching");
          setGpsMessage(`GPS fix is weak · accuracy ${Math.round(update.accuracyMeters)} m`);
          return;
        }
        const now = update.timestamp > 0 ? update.timestamp : Date.now();
        let derivedSpeed = 0;
        if (previous && now > previous.timestamp) {
          const distance = haversineMeters(previous, update);
          const elapsed = (now - previous.timestamp) / 1000;
          if (distance < 500 && elapsed < 120 && distance >= 3) {
            setGpsTripKm(v => (v ?? 0) + distance / 1000);
            derivedSpeed = distance / elapsed * 3.6;
            if (derivedSpeed < 2) derivedSpeed = 0; // suppress stationary GPS jitter
          }
        }
        previous = { ...update, timestamp: now };
        setGpsCoords({ latitude: update.latitude, longitude: update.longitude });
        setGpsTripKm(v => v ?? 0);
        setTripStartAt(prev => (prev === null ? now : prev));
        // Native payload already reports speed in km/h (Location.getSpeed() * 3.6).
        setFloatSpeedKmh(Math.round(update.speedKmh !== null ? update.speedKmh : derivedSpeed));
        setLastGpsSpeedAt(Date.now());
        setGpsState("fix");
        setGpsMessage(update.accuracyMeters !== null ? `GPS fix · accuracy ${Math.round(update.accuracyMeters)} m` : "GPS fix");
      };
      const offUpdate = onNativeEvent("gpsUpdate", parseGpsUpdate, applyUpdate);
      const offStatus = onNativeEvent("gpsStatus", parseStatusDetail, (status) => {
        const mapped = interpretGpsStatus(status);
        setGpsState(mapped.state);
        setGpsMessage(mapped.message);
        if (mapped.state !== "fix") { setFloatSpeedKmh(null); setLastGpsSpeedAt(null); }
      });
      let started = false;
      try {
        const lastKnown = parseGpsUpdate(bridge.getLastKnownGps());
        if (lastKnown) applyUpdate(lastKnown);
        bridge.startGpsUpdates();
        started = true;
      } catch {
        setGpsMessage("Native GPS failed to start; using browser location");
      }
      if (started) return () => { offUpdate(); offStatus(); };
      offUpdate();
      offStatus();
    }

    // Browser geolocation fallback (desktop preview, or a WebView without native GPS).
    if (!("geolocation" in navigator)) {
      setGpsState("unavailable"); setGpsMessage("Geolocation API is not available in this browser"); return;
    }
    let previous: GeolocationCoordinates | null = null;
    let previousAt = 0;
    const watchId = navigator.geolocation.watchPosition((position) => {
      const coords = position.coords;
      if (coords.accuracy > GPS_MAX_ACCURACY_METERS) {
        setFloatSpeedKmh(null);
        setLastGpsSpeedAt(null);
        setGpsCoords(null);
        setGpsState("searching"); setGpsMessage(`GPS fix is weak · accuracy ${Math.round(coords.accuracy)} m`); return;
      }
      const now = position.timestamp || Date.now();
      let derivedSpeed = 0;
      if (previous && previousAt && now > previousAt) {
        const distance = haversineMeters(previous, coords);
        const elapsed = (now - previousAt) / 1000;
        if (distance < 500 && elapsed < 120 && distance >= 3) {
          setGpsTripKm(v => (v ?? 0) + distance / 1000);
          derivedSpeed = distance / elapsed * 3.6;
          if (derivedSpeed < 2) derivedSpeed = 0; // suppress stationary GPS jitter
        }
      }
      setGpsTripKm(v => v ?? 0);
      setGpsCoords({ latitude: coords.latitude, longitude: coords.longitude });
      setTripStartAt(prev => (prev === null ? now : prev));
      const reportedSpeed = coords.speed;
      setFloatSpeedKmh(Math.round(reportedSpeed != null && Number.isFinite(reportedSpeed) && reportedSpeed >= 0 ? reportedSpeed * 3.6 : derivedSpeed));
      setLastGpsSpeedAt(Date.now());
      if (coords.heading != null && Number.isFinite(coords.heading)) setHeading(coords.heading);
      previous = coords; previousAt = now;
      setGpsState("fix"); setGpsMessage(`GPS fix · accuracy ${Math.round(coords.accuracy)} m`);
    }, (error) => {
      setFloatSpeedKmh(null);
      if (error.code === error.PERMISSION_DENIED) { setGpsState("denied"); setGpsMessage("Location permission denied. Allow location in browser settings."); }
      else { setGpsState("unavailable"); setGpsMessage(error.message || "Unable to obtain GPS position"); }
    }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  // OBD-II: the native bridge moves raw ELM327 text; ObdEngine validates everything.
  useEffect(() => {
    const bridge = getKittaNative();
    if (!bridge) return;
    const engine = new ObdEngine({
      createTransport: (kind, address) => new NativeObdTransport(bridge, kind, address),
      onChange: status => setObdStatus(status),
      onTelemetry: telemetry => setObd(telemetry),
    });
    obdEngineRef.current = engine;
    return () => {
      engine.dispose();
      obdEngineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const offDevice = onNativeEvent("obdDevice", parseObdDevice, device => {
      if (!device) return;
      setObdDevices(prev => mergeAdapters(prev.filter(adapter => adapter.paired), [device, ...prev.filter(adapter => !adapter.paired)]));
    });
    const offScan = onNativeEvent("obdScan", parseObdScan, event => {
      setObdScanning(event.state === "started");
      if (event.message) setObdScanMessage(event.message);
    });
    return () => { offDevice(); offScan(); };
  }, []);

  const loadObdDevices = () => {
    const bridge = getKittaNative();
    let bonded: ObdAdapterInfo[] = [];
    if (bridge && typeof bridge.obdGetBondedDevices === "function") {
      try { bonded = parseObdAdapterList(bridge.obdGetBondedDevices()); } catch { bonded = []; }
    }
    setObdDevices(prev => mergeAdapters(bonded, prev));
  };
  const selectObdAdapter = (device: ObdAdapterInfo) => {
    const key = adapterKey(device);
    setSelectedObdKey(key);
    try { localStorage.setItem("kittadeck-obd-adapter", key); } catch { /* ignore storage errors */ }
  };
  const connectObdAdapter = (device: ObdAdapterInfo) => {
    const engine = obdEngineRef.current;
    if (!engine) { setObdScanMessage("Native Bluetooth bridge is available only in the Android app."); return; }
    selectObdAdapter(device);
    void engine.connect(device);
  };
  const reconnectObd = () => {
    const engine = obdEngineRef.current;
    if (!engine) return;
    if (engine.getSelectedAdapter()) void engine.reconnect();
    else if (selectedObd) void engine.connect(selectedObd);
  };
  const disconnectObd = () => { obdEngineRef.current?.disconnect(); };
  const startObdScan = () => {
    const bridge = getKittaNative();
    if (!bridge || typeof bridge.obdStartScan !== "function") { setObdScanMessage("Native Bluetooth bridge is available only in the Android app."); return; }
    setObdScanning(true);
    setObdScanMessage("Scanning for Bluetooth LE OBD adapters…");
    try { bridge.obdStartScan(); } catch { setObdScanning(false); setObdScanMessage("Could not start the Bluetooth LE scan."); }
  };
  const stopObdScan = () => {
    const bridge = getKittaNative();
    if (bridge && typeof bridge.obdStopScan === "function") { try { bridge.obdStopScan(); } catch { /* ignore */ } }
    setObdScanning(false);
  };
  const readDtcCodes = async () => {
    const engine = obdEngineRef.current;
    if (!engine) return;
    setObdDtcBusy(true);
    try { await engine.readDtcs(); } finally { setObdDtcBusy(false); }
  };
  const clearDtcCodes = async () => {
    const engine = obdEngineRef.current;
    if (!engine) return;
    const confirmed = window.confirm(
      "Clear all stored diagnostic trouble codes?\n\nWarning: this erases stored code and freeze-frame information and may reset emission readiness monitors. Continue only after the fault is repaired.",
    );
    if (!confirmed) return;
    setObdDtcBusy(true);
    try { await engine.clearDtcs(); } finally { setObdDtcBusy(false); }
  };
  const saveCurrentTrip = () => {
    const result = trySaveTrip({ gpsState, gpsTripKm, tripStartAt, lastSavedTripStart });
    if (!result.ok) {
      setTripHistoryMessage(result.message);
      return;
    }
    setTripHistory(prev => [result.record, ...prev].slice(0, 20));
    setLastSavedTripStart(tripStartAt);
    setTripHistoryMessage("Trip saved to local history.");
  };
  const resetTrip = () => {
    saveCurrentTrip();
    setGpsTripKm(v => (v === null ? null : 0));
    setTripStartAt(Date.now());
    obdEngineRef.current?.resetTrip();
    setObd(prev => (prev ? { ...prev, tripKm: 0, avgMileageKml: null, rangeKm: null } : prev));
  };
  const addFuelEntry = () => {
    const result = tryAddFuelEntry({ quantity: fuelQuantity, price: fuelPrice, distance: fuelDistance });
    if (!result.ok) {
      setFuelMessage(result.message);
      return;
    }
    setFuelEntries(prev => [result.entry, ...prev].slice(0, 30));
    setFuelQuantity("");
    setFuelPrice("");
    setFuelDistance("");
    setFuelMessage("Fuel entry saved. Mileage is calculated from the entered distance, not measured by the ECU.");
  };
  const addMaintenanceReminder = () => {
    const result = tryAddMaintenanceReminder({ description: maintenanceDesc, dueDate: maintenanceDueDate, dueDistance: maintenanceDueDistance });
    if (!result.ok) {
      setMaintenanceMessage(result.message);
      return;
    }
    setMaintenanceItems(prev => [result.item, ...prev].slice(0, 30));
    setMaintenanceDesc("");
    setMaintenanceDueDate("");
    setMaintenanceDueDistance("");
    setMaintenanceMessage("Maintenance reminder saved locally.");
  };
  const showNotice = (message: string, actionLabel?: string, action?: () => void) => {
    setNotice({ message, actionLabel, action });
  };
  const readInstalledApps = (): InstalledApp[] => {
    const bridge = getKittaNative();
    if (!bridge || typeof bridge.getInstalledApps !== "function") return [];
    try { return parseInstalledApps(bridge.getInstalledApps()); } catch { return []; }
  };
  const refreshInstalledApps = (): InstalledApp[] => {
    if (getKittaNative() === null) {
      setInstalledApps([]);
      setAppsMessage("The app drawer is available only in the Android app.");
      return [];
    }
    setAppsLoading(true);
    const apps = readInstalledApps();
    setInstalledApps(apps);
    setAppsMessage(apps.length === 0 ? "No launchable apps were found." : "");
    setAppsLoading(false);
    return apps;
  };
  const openBrowser = (url?: string) => {
    const bridge = getKittaNative();
    if (!bridge || typeof bridge.browserOpen !== "function") {
      showNotice("Browser is available only in the Android app.");
      return;
    }
    try {
      let targetUrl = "";
      if (url && url.trim().length > 0) {
        const resolved = resolveAddressInput(url);
        if (resolved.type !== "empty") targetUrl = resolved.url;
      }
      const result = JSON.parse(bridge.browserOpen(targetUrl));
      if (!result.ok) showNotice(result.message || "Could not open the browser.");
    } catch {
      showNotice("Could not open the browser.");
    }
  };
  const launchAppPackage = (app: InstalledApp): boolean => {
    const bridge = getKittaNative();
    if (!bridge || typeof bridge.launchApp !== "function") {
      showNotice("App launch is available only in the Android app.");
      return false;
    }
    try {
      const result = parseAppLaunchResult(bridge.launchApp(app.packageName, app.activityName));
      if (!result.ok) showNotice(result.message || `Could not open ${app.label}.`, "Open Apps", () => setScreen("Apps"));
      return result.ok;
    } catch {
      showNotice(`Could not open ${app.label}.`);
      return false;
    }
  };
  const launchFeatureApp = (keywords: string[], featureName: string, fallback?: () => void, fallbackLabel?: string): boolean => {
    const app = findAppByKeywords(readInstalledApps(), keywords);
    if (!app) {
      showNotice(`${featureName} app was not found on this device.`, fallbackLabel, fallback);
      return false;
    }
    return launchAppPackage(app);
  };
  const launchYouTube = () => {
    const app = findAppByKeywords(readInstalledApps(), ["youtube"]);
    if (app && launchAppPackage(app)) return;
    showNotice("Opening YouTube in KittaCarDeck Browser.");
    openBrowser("https://www.youtube.com");
  };
  const launchMusic = () => {
    const bridge = getKittaNative();
    if (!bridge || typeof bridge.launchMusic !== "function") {
      showNotice("Music app launch is available only in the Android app.");
      return;
    }
    try {
      const result = JSON.parse(bridge.launchMusic());
      if (result.ok) return;
    } catch { /* fall back to the installed app list */ }
    // Head-unit music apps often do not declare CATEGORY_APP_MUSIC. Match the
    // installed launcher list instead, same idea as CarLauncherFixed.
    launchFeatureApp(["music", "fm music", "bt music", "player", "spotify", "mp3", "audio"], "Music", () => setScreen("Apps"), "Open Apps");
  };
  const launchPhone = () => {
    const bridge = getKittaNative();
    if (!bridge || typeof bridge.launchPhone !== "function") {
      showNotice("Phone app launch is available only in the Android app.");
      return;
    }
    try {
      const result = JSON.parse(bridge.launchPhone());
      if (result.ok) return;
    } catch { /* fall back to the installed app list */ }
    launchFeatureApp(["phone", "dialer", "bt phone", "bluetooth"], "Phone", () => setScreen("Apps"), "Open Apps");
  };
  const launchRadio = () => launchFeatureApp(["fm radio", "radio", "fm", "tuner"], "Radio", () => setScreen("Apps"), "Open Apps");
  const launchBluetooth = () => launchFeatureApp(["bluetooth", "bt", "bt handset", "bt phone", "bt music"], "Bluetooth", () => setScreen("Apps"), "Open Apps");
  const launchNavigation = async (appId: NavigationAppId) => {
    const bridge = getKittaNative();
    if (!bridge || typeof bridge.navLaunch !== "function") {
      setNavStatus("Navigation launch is available only in the Android app.");
      showNotice("Navigation launch is available only in the Android app.");
      return;
    }
    setNavBusy(true);
    setNavStatus(`Opening ${appId === "googleMaps" ? "Google Maps" : "Mappls"}…`);
    try {
      const url = appId === "googleMaps"
        ? buildGoogleMapsUrl(navDestination, gpsCoords)
        : buildMapplsUrl(navDestination, gpsCoords);
      const result = parseNavigationLaunchResult(bridge.navLaunch(appId, url));
      setNavStatus(result.message);
      if (result.ok) {
        setNavApp(appId);
        return;
      }
      const fallbackId: NavigationAppId = appId === "googleMaps" ? "mappls" : "googleMaps";
      if (navAvailability.some(item => item.id === fallbackId && item.installed)) {
        const fallbackUrl = fallbackId === "googleMaps"
          ? buildGoogleMapsUrl(navDestination, gpsCoords)
          : buildMapplsUrl(navDestination, gpsCoords);
        const fallbackResult = parseNavigationLaunchResult(bridge.navLaunch(fallbackId, fallbackUrl));
        setNavStatus(fallbackResult.message);
        if (fallbackResult.ok) {
          setNavApp(fallbackId);
          return;
        }
      }
      showNotice("No navigation app is available. Opening the map in KittaCarDeck Browser.");
      openBrowser(buildGoogleMapsUrl(navDestination, gpsCoords));
    } catch {
      setNavStatus("Navigation launch failed.");
      showNotice("Navigation launch failed.");
    } finally {
      setNavBusy(false);
    }
  };
  const handleDock = (label: DockAction) => {
    setNotice(null);
    if (label === "Apps") { setScreen("Apps"); return; }
    if (label === "Browser") { openBrowser(); return; }
    if (label === "Navi") { void launchNavigation(navApp); return; }
    if (label === "Music") { launchMusic(); return; }
    if (label === "Phone") { launchPhone(); return; }
    if (label === "YouTube") { launchYouTube(); return; }
    if (label === "Radio") { launchRadio(); return; }
    if (label === "Bluetooth") { launchBluetooth(); return; }
  };
  const open = (target: Screen) => setScreen(target);
  useEffect(() => { if (screen === "Settings") loadObdDevices(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [screen]);
  useEffect(() => { localStorage.setItem("kittadeck-speed-unit", speedUnit); }, [speedUnit]);
  useEffect(() => { localStorage.setItem("kittadeck-theme", theme); }, [theme]);
  useEffect(() => { localStorage.setItem("kittadeck-background", background); }, [background]);
  useEffect(() => { localStorage.setItem("kittadeck-vehicle", vehicle); }, [vehicle]);
  useEffect(() => { localStorage.setItem("kittadeck-clock-format", clockFormat); }, [clockFormat]);
  useEffect(() => { localStorage.setItem("kittadeck-nav-app", navApp); }, [navApp]);
  useEffect(() => { localStorage.setItem("kittadeck-vehicle-lights", String(vehicleLightsOn)); }, [vehicleLightsOn]);
  useEffect(() => { try { localStorage.setItem("kittadeck-trip-history", JSON.stringify(tripHistory)); } catch { /* ignore */ } }, [tripHistory]);
  useEffect(() => { try { localStorage.setItem("kittadeck-fuel-log", JSON.stringify(fuelEntries)); } catch { /* ignore */ } }, [fuelEntries]);
  useEffect(() => { try { localStorage.setItem("kittadeck-maintenance", JSON.stringify(maintenanceItems)); } catch { /* ignore */ } }, [maintenanceItems]);
  useEffect(() => {
    refreshInstalledApps();
  }, []);
  useEffect(() => {
    if (screen === "Apps") refreshInstalledApps();
  }, [screen]);
  useEffect(() => {
    if (screen !== "Apps") return;
    const onVisible = () => { if (document.visibilityState === "visible") refreshInstalledApps(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [screen]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 10000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const bridge = getKittaNative();
    if (!bridge || typeof bridge.navGetAvailableApps !== "function") { setNavAvailability([]); return; }
    try { setNavAvailability(parseNavigationAvailability(bridge.navGetAvailableApps())); }
    catch { setNavAvailability([]); }
  }, []);
  useEffect(() => {
    const bridge = getKittaNative();
    if (!bridge || typeof bridge.browserEngineInfo !== "function") { setBrowserEngine(null); return; }
    try { setBrowserEngine(parseBrowserEngineInfo(bridge.browserEngineInfo())); } catch { setBrowserEngine(null); }
  }, [screen]);
  useEffect(() => {
    if (navAvailability.length === 0) return;
    const selected = navAvailability.find(item => item.id === navApp);
    if (selected && !selected.installed) {
      const available = navAvailability.find(item => item.installed);
      if (available) setNavApp(available.id);
    }
  }, [navAvailability, navApp]);

  const now = clock.getTime();
  const telemetry = selectTelemetry({ gpsState, gpsSpeedKmh: floatSpeedKmh, gpsTripKm, obd, now });
  const obdLive = obd !== null && isTelemetryFresh(obd.timestamp, now);
  const obdConnected = obdStatus.state === "connected";
  const obdBusy = obdStatus.state === "connecting" || obdStatus.state === "initializing" || obdStatus.state === "reconnecting";
  const obdLastResponse = obdStatus.lastResponseAt;
  const obdStale = obdLastResponse === null || !isTelemetryFresh(obdLastResponse, now);
  const hasBridge = getKittaNative() !== null;
  const filteredApps = filterInstalledApps(installedApps, appsQuery);
  const googleInstalled = navAvailability.some(item => item.id === "googleMaps" && item.installed);
  const mapplsInstalled = navAvailability.some(item => item.id === "mappls" && item.installed);
  const selectedNavInstalled = navAvailability.find(item => item.id === navApp)?.installed ?? false;
  const speedKmh = telemetry.speedKmh;
  const displayedSpeed = speedKmh === null ? null : speedUnit === "mph" ? Math.round(speedKmh * 0.621371) : Math.round(speedKmh);
  const gaugeMax = speedUnit === "mph" ? 120 : 200;
  const gaugeLabels = speedUnit === "mph" ? Array.from({length: 11}, (_,i) => i*12) : Array.from({length: 11}, (_,i) => i*20);
  const distanceUnit = speedUnit === "mph" ? "mi" : "km";
  const displayedTrip = telemetry.tripKm === null ? null : speedUnit === "mph" ? telemetry.tripKm * 0.621371 : telemetry.tripKm;
  const displayedRange = telemetry.rangeKm === null ? null : speedUnit === "mph" ? telemetry.rangeKm * 0.621371 : telemetry.rangeKm;
  const displayedMileage = telemetry.avgMileageKml === null ? null : speedUnit === "mph" ? telemetry.avgMileageKml * 2.35214583 : telemetry.avgMileageKml;
  const tripText = displayedTrip === null ? "N/A" : `${displayedTrip.toFixed(1)} ${distanceUnit}`;
  const rangeText = displayedRange === null ? "N/A" : `${Math.round(displayedRange)} ${distanceUnit}`;
  const unitLabel = speedUnit === "mph" ? "mph" : "km/h";
  const mileageUnit = speedUnit === "mph" ? "mpg" : "km/l";
  const mileageText = displayedMileage === null ? "N/A" : `${displayedMileage.toFixed(1)} ${mileageUnit}`;
  const speedTitle = telemetry.speedSource === "obd" ? "OBD SPEED" : telemetry.speedSource === "gps" ? "GPS SPEED" : "SPEED";
  const tripSourceLabel = telemetry.tripSource === "obd" ? "OBD" : telemetry.tripSource === "gps" ? "GPS" : "N/A";
  const needleAngle = -135 + Math.min(displayedSpeed ?? 0, gaugeMax) / gaugeMax * 270;
  const selectedVehicle = vehicles.find(item => item.id === vehicle) ?? vehicles[0];
  const gpsSpeedFresh = floatSpeedKmh !== null && lastGpsSpeedAt !== null && Date.now() - lastGpsSpeedAt <= 5000;
  const sceneMoving = screen === "Home" && gpsState === "fix" && gpsSpeedFresh && (floatSpeedKmh ?? 0) > 3;
  const sceneDuration = sceneMoving ? Math.max(0.8, 8 - ((floatSpeedKmh ?? 0) - 3) * 0.06) : 0;
  return <main className={`kittadeck-screen theme-${theme} background-${background}`}>
    <img className={`dashboard-art background-art-${background}`} src={backgroundImages[background]} alt={`${background} highway with a ${selectedVehicle.name} viewed from behind`} />
    <div className={`scene-scenery theme-${theme} ${sceneMoving ? "moving" : "static"}`} aria-hidden="true" style={sceneMoving ? { animationDuration: `${sceneDuration}s` } : undefined}>
      <span className="scenery-layer scenery-sky" />
      <span className="scenery-layer scenery-hills" style={sceneMoving ? { animationDuration: `${sceneDuration * 2.2}s` } : undefined} />
      <span className="scenery-layer scenery-trees" style={sceneMoving ? { animationDuration: `${sceneDuration * 1.4}s` } : undefined} />
      <span className="scenery-layer scenery-road" style={sceneMoving ? { animationDuration: `${sceneDuration}s` } : undefined} />
    </div>
    <div className="scene-shade" />
    <div className="vehicle-stage" aria-hidden="true">
      <img className="vehicle-art" src={selectedVehicle.image} alt={`${selectedVehicle.name} rear view`} />
      <div className={`vehicle-lamps ${vehicleLightsOn ? "on" : "off"}`} aria-hidden="true">
        <span className="vehicle-lamp left" />
        <span className="vehicle-lamp right" />
      </div>
    </div>
    <header className="top-status">
      <div className="brand"><span className="brand-mark">S</span><span className="brand-vehicle">{selectedVehicle.shortName}</span><span className="brand-sub">KITTA CAR DECK</span></div>
      <div className="status-icons">
        <span className={gpsState === "fix" ? "gps-good" : "gps-pending"} title={gpsMessage}><MapPin/> {gpsState === "fix" ? "GPS FIX" : "GPS"}</span>
        <Bluetooth className="blue"/><Wifi className="white"/><span className="signal"><Signal/> 4G</span>
        <span className="status-time">{clock.toLocaleTimeString([], {hour:"2-digit", minute:"2-digit", hour12:clockFormat === "12h"})}</span><span className="status-date">{clock.toLocaleDateString([], {weekday:"short", day:"2-digit", month:"short"})}</span>
      </div>
    </header>
    <nav className="side-hotspots" aria-label="Dashboard navigation">
      {sideItems.map(({label, icon: Icon}) => <button key={label} className={`side-hotspot ${screen === label ? "active" : ""}`} onClick={() => open(label)} title={label}><Icon/><span>{label}</span></button>)}
    </nav>
    <section className="speed-panel" aria-label={speedTitle.toLowerCase()}>
      <div className="speed-title"><Gauge/> {speedTitle}</div>
      <svg className="speed-gauge" viewBox="0 0 240 240" role="img" aria-label={`Speed ${displayedSpeed === null ? "not available" : displayedSpeed} ${unitLabel}`}>
        <circle cx="120" cy="120" r="103" className="gauge-track"/>
        <circle cx="120" cy="120" r="96" className="gauge-ring"/>
        {Array.from({length:21}, (_,i) => { const angle = -135 + i*13.5; const radian = angle*Math.PI/180; const x1=120+Math.cos(radian)*86,y1=120+Math.sin(radian)*86,x2=120+Math.cos(radian)*96,y2=120+Math.sin(radian)*96; return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className={i%2===0?"gauge-tick major":"gauge-tick"}/>; })}
        {Array.from({length:11}, (_,i) => { const angle=(-135+i*27)*Math.PI/180; return <text key={i} x={120+Math.cos(angle)*72} y={124+Math.sin(angle)*72} className="gauge-number" textAnchor="middle">{gaugeLabels[i]}</text>; })}
        <line x1="120" y1="120" x2="120" y2="38" className="gauge-needle" transform={`rotate(${needleAngle} 120 120)`}/><circle cx="120" cy="120" r="8" className="gauge-hub"/>
      </svg>
      <div className="speed-reading"><strong>{displayedSpeed === null ? "N/A" : displayedSpeed}</strong><span>{unitLabel}</span></div>
    </section>
    <section className="telemetry-overlay">
      <div><Navigation/><small>TRIP · {tripSourceLabel}</small><b>{tripText}</b></div>
      <div><CarFront/><small>RANGE · OBD</small><b>{rangeText}</b></div>
      <div><Gauge/><small>AVG. MILEAGE · OBD</small><b>{mileageText}</b></div>
      <p>{obdLive ? "Vehicle values use live OBD-II ECU data. Unsupported or missing values show N/A." : "Range and average mileage need a connected OBD-II adapter. Values not measured by the ECU show N/A."}</p>
    </section>
    <button className="weather-card" onClick={() => open("Apps")} aria-label="Weather details"><CloudSun/><span><small>Bengaluru</small><b>26°C</b><em>Mostly Sunny</em></span></button>
    <button className="music-card" onClick={launchMusic} aria-label="Open music app"><span className="track-art"><Music2/></span><span className="track-copy"><b>Kesariya</b><small>Arijit Singh</small></span><span className="play-control"><Play/></span></button>
    <button className="maps-card" onClick={() => open("Navi")} aria-label="Start navigation"><MapPin/><span><b>Navigate</b><small>Tap to start</small></span><ChevronRight/></button>
    <nav className="dock-hotspots" aria-label="App dock">
      {dockItems.map(({label, icon: Icon, color}) => <button key={label} className={`dock-hotspot ${color}`} onClick={() => handleDock(label)} title={label}><span className="dock-icon"><Icon/></span><span>{label}</span></button>)}
    </nav>
    <div className="gps-toast"><LocateFixed/><span>{gpsMessage}</span></div>
    {screen === "Apps" && <section className="app-drawer" role="dialog" aria-modal="true" aria-label="Installed apps">
      <header className="app-drawer-header">
        <h2>Apps</h2>
        <label className="app-drawer-search">
          <Search/>
          <input value={appsQuery} onChange={event => setAppsQuery(event.target.value)} placeholder="Search apps" aria-label="Search installed apps" />
        </label>
        <button className="app-drawer-button" onClick={() => { refreshInstalledApps(); }}><RefreshCw/> Refresh</button>
        <button className="app-drawer-button" onClick={() => { setScreen("Home"); setAppsQuery(""); }} aria-label="Close apps drawer"><X/> Close</button>
      </header>
      <div className="app-grid">
        {filteredApps.map(app => <button key={`${app.packageName}/${app.activityName}`} className="app-tile" onClick={() => launchAppPackage(app)} title={app.label}>
          {app.icon ? <img src={app.icon} alt="" /> : <span className="app-icon-fallback">{app.label.slice(0, 1).toUpperCase()}</span>}
          <span>{app.label}</span>
        </button>)}
        {!appsLoading && filteredApps.length === 0 && <div className="app-empty">{appsMessage || (installedApps.length > 0 ? "No apps match your search." : "No launchable apps were found.")}</div>}
        {appsLoading && <div className="app-empty">Loading installed apps…</div>}
      </div>
    </section>}
    {notice && <div className="action-notice" role="status">
      <span>{notice.message}</span>
      {notice.actionLabel && notice.action && <button onClick={() => { const run = notice.action; setNotice(null); run?.(); }}>{notice.actionLabel}</button>}
      <button onClick={() => setNotice(null)} aria-label="Dismiss message"><X/></button>
    </div>}
    {screen !== "Home" && screen !== "Apps" && <section className="screen-dialog" role="dialog" aria-modal="true" aria-label={screen}>
      <button className="dialog-close" onClick={() => setScreen("Home")} aria-label="Close"><X/></button>
      <div className="dialog-eyebrow">KITTA CAR DECK</div><h2>{screen}</h2>
             {screen === "Navi" ? <div className="navi-content">
          <h3>Navigation</h3>
          <div className="settings-status"><span>GPS location</span><b>{gpsCoords ? "AVAILABLE" : "UNAVAILABLE"}</b><small>{gpsCoords ? `${gpsCoords.latitude.toFixed(6)}, ${gpsCoords.longitude.toFixed(6)}` : "Current location is not available. Navigation opens without an origin."}</small></div>
          <div className="settings-row telemetry-setting"><span><b>Destination</b><small>Address, place name, or latitude,longitude</small></span><input className="nav-destination" value={navDestination} onChange={event => setNavDestination(event.target.value)} placeholder="Enter destination" /></div>
          <div className="settings-row telemetry-setting"><span><b>Navigation app</b><small>Choose the app to launch</small></span><div className="settings-options"><button className={navApp === "googleMaps" ? "selected" : ""} disabled={!googleInstalled} onClick={() => setNavApp("googleMaps")}>Google Maps</button><button className={navApp === "mappls" ? "selected" : ""} disabled={!mapplsInstalled} onClick={() => setNavApp("mappls")}>Mappls</button></div></div>
          <div className="settings-row telemetry-setting"><span><small>{navStatus || "External apps open outside KittaCarDeck. No map SDK is embedded."}</small></span><div className="settings-options"><button className="settings-reset" disabled={navBusy || !selectedNavInstalled} onClick={() => void launchNavigation(navApp)}>{navBusy ? "Opening…" : "Start navigation"}</button></div></div>
          <div className="settings-row telemetry-setting"><span><b>Shortcuts</b><small>Launch a navigation app directly</small></span><div className="settings-options"><button className="settings-reset" disabled={navBusy || !googleInstalled} onClick={() => void launchNavigation("googleMaps")}>Google Maps</button><button className="settings-reset" disabled={navBusy || !mapplsInstalled} onClick={() => void launchNavigation("mappls")}>Mappls</button></div></div>
          {!googleInstalled && <div className="settings-status"><span>Google Maps</span><b>NOT INSTALLED</b><small>Install Google Maps to use this shortcut.</small></div>}
          {!mapplsInstalled && <div className="settings-status"><span>Mappls</span><b>NOT INSTALLED</b><small>Install Mappls to use this shortcut.</small></div>}
          {!hasBridge && <div className="settings-status"><span>Navigation</span><b>UNAVAILABLE</b><small>Navigation launch is available only in the Android app.</small></div>}
        </div>
       : screen === "Settings" ? <div className="settings-content">
          <section className="settings-group"><h3>Vehicle gallery</h3>
            <div className="vehicle-gallery" role="group" aria-label="Select vehicle">
              {vehicles.map(item => <button key={item.id} className={`vehicle-option ${vehicle === item.id ? "selected" : ""}`} onClick={() => setVehicle(item.id)} aria-pressed={vehicle === item.id} title={item.name}>
                <span className="vehicle-thumb"><img src={item.image} alt={`${item.name} rear view`} /></span>
                <span className="vehicle-name">{item.name}</span>
              </button>)}
            </div>
          </section>
          <section className="settings-group"><h3>Vehicle lighting</h3>
            <div className="settings-row telemetry-setting"><span><b>Lights</b><small>Manual control. Not synchronized with the vehicle light switch.</small></span><div className="settings-options"><button className={vehicleLightsOn ? "selected" : ""} onClick={() => setVehicleLightsOn(true)}>ON</button><button className={!vehicleLightsOn ? "selected" : ""} onClick={() => setVehicleLightsOn(false)}>OFF</button></div></div>
            <div className="settings-row telemetry-setting"><span><small>The selected lighting state is preserved when you change the vehicle.</small></span></div>
          </section>
          <section className="settings-group"><h3>Trip history</h3>
            <div className="settings-row telemetry-setting"><span><b>Current trip</b><small>{tripText} · {tripStartAt ? `started ${new Date(tripStartAt).toLocaleTimeString()}` : "not started"}</small></span><div className="settings-options"><button className="settings-reset" onClick={saveCurrentTrip}>Save trip</button><button className="settings-reset" onClick={resetTrip}><RotateCcw/> Reset trip</button></div></div>
            {tripHistoryMessage && <div className="settings-status"><span>Trip history</span><b>{tripHistoryMessage.includes("saved") ? "SAVED" : "INFO"}</b><small>{tripHistoryMessage}</small></div>}
            {tripHistory.map(trip => <div key={trip.id} className="settings-row telemetry-setting"><span><b>{trip.distanceKm.toFixed(2)} km</b><small>{new Date(trip.startAt).toLocaleString()} to {new Date(trip.endAt).toLocaleTimeString()} · {Math.round(trip.durationSeconds / 60)} min · avg {trip.averageSpeedKmh === null ? "N/A" : trip.averageSpeedKmh.toFixed(1)} km/h</small></span></div>)}
            {tripHistory.length > 0 && <div className="settings-row telemetry-setting"><span><small>Saved trips use valid GPS data only.</small></span><div className="settings-options"><button className="settings-reset" onClick={() => setTripHistory([])}>Clear history</button></div></div>}
          </section>
          <section className="settings-group"><h3>Fuel log</h3>
            <div className="settings-row telemetry-setting"><span><b>Add fuel entry</b><small>Manual record. Mileage is calculated from the entered distance.</small></span></div>
            <div className="settings-row telemetry-setting"><span><b>Quantity (litres)</b></span><input className="nav-destination" value={fuelQuantity} onChange={event => setFuelQuantity(event.target.value)} placeholder="e.g. 35" /></div>
            <div className="settings-row telemetry-setting"><span><b>Price per litre</b></span><input className="nav-destination" value={fuelPrice} onChange={event => setFuelPrice(event.target.value)} placeholder="e.g. 102.5" /></div>
            <div className="settings-row telemetry-setting"><span><b>Distance since last fill (km)</b></span><input className="nav-destination" value={fuelDistance} onChange={event => setFuelDistance(event.target.value)} placeholder="optional" /></div>
            <div className="settings-row telemetry-setting"><span><small>{fuelMessage || "Calculated mileage is not an ECU-measured value."}</small></span><div className="settings-options"><button className="settings-reset" onClick={addFuelEntry}>Add entry</button></div></div>
            {fuelEntries.map(entry => <div key={entry.id} className="settings-row telemetry-setting"><span><b>{entry.totalCost.toFixed(2)}</b><small>{entry.date} · {entry.quantityLitres.toFixed(2)} L · {entry.pricePerLitre.toFixed(2)}/L{entry.distanceKm !== null ? ` · ${entry.distanceKm.toFixed(1)} km` : ""}{entry.calculatedMileageKml !== null ? ` · ${entry.calculatedMileageKml.toFixed(2)} km/L calculated` : ""}</small></span></div>)}
            {fuelEntries.length > 0 && <div className="settings-row telemetry-setting"><span><small>ECU average mileage is shown separately in telemetry.</small></span><div className="settings-options"><button className="settings-reset" onClick={() => setFuelEntries([])}>Clear log</button></div></div>}
          </section>
          <section className="settings-group"><h3>Maintenance reminders</h3>
            <div className="settings-row telemetry-setting"><span><b>Service description</b></span><input className="nav-destination" value={maintenanceDesc} onChange={event => setMaintenanceDesc(event.target.value)} placeholder="e.g. Oil change" /></div>
            <div className="settings-row telemetry-setting"><span><b>Due date</b></span><input className="nav-destination" type="date" value={maintenanceDueDate} onChange={event => setMaintenanceDueDate(event.target.value)} /></div>
            <div className="settings-row telemetry-setting"><span><b>Due distance (km)</b></span><input className="nav-destination" value={maintenanceDueDistance} onChange={event => setMaintenanceDueDistance(event.target.value)} placeholder="optional" /></div>
            <div className="settings-row telemetry-setting"><span><small>{maintenanceMessage || "Reminders are stored locally."}</small></span><div className="settings-options"><button className="settings-reset" onClick={addMaintenanceReminder}>Add reminder</button></div></div>
            {maintenanceItems.map(item => <div key={item.id} className="settings-row telemetry-setting"><span><b>{item.description}</b><small>Due {item.dueDate}{item.dueDistanceKm !== null ? ` · ${item.dueDistanceKm} km` : ""} · {item.status}</small></span></div>)}
            {maintenanceItems.length > 0 && <div className="settings-row telemetry-setting"><span><small>Status is based on the due date.</small></span><div className="settings-options"><button className="settings-reset" onClick={() => setMaintenanceItems([])}>Clear reminders</button></div></div>}
          </section>
          <section className="settings-group"><h3>Display & Appearance</h3>
            <div className="settings-row"><span>Speed unit</span><div className="settings-options"><button className={speedUnit === "kmh" ? "selected" : ""} onClick={() => setSpeedUnit("kmh")}>KM/H</button><button className={speedUnit === "mph" ? "selected" : ""} onClick={() => setSpeedUnit("mph")}>MPH</button></div></div>
            <div className="settings-row"><span>Theme</span><div className="settings-options"><button className={theme === "dark" ? "selected" : ""} onClick={() => setTheme("dark")}>Dark</button><button className={theme === "light" ? "selected" : ""} onClick={() => setTheme("light")}>Light</button></div></div>
            <div className="settings-row background-row"><span>Dashboard background</span><div className="settings-options"><button className={background === "sunset" ? "selected" : ""} onClick={() => setBackground("sunset")}>Sunset</button><button className={background === "night" ? "selected" : ""} onClick={() => setBackground("night")}>Night</button><button className={background === "day" ? "selected" : ""} onClick={() => setBackground("day")}>Day</button></div></div>
            <div className="settings-row"><span>Clock format</span><div className="settings-options"><button className={clockFormat === "24h" ? "selected" : ""} onClick={() => setClockFormat("24h")}>24-hour</button><button className={clockFormat === "12h" ? "selected" : ""} onClick={() => setClockFormat("12h")}>12-hour</button></div></div>
          </section>
          <section className="settings-group"><h3>Telemetry</h3>
            <div className="settings-row telemetry-setting"><span><b>Trip distance</b><small>{telemetry.tripSource === "obd" ? "OBD-II native trip counter" : telemetry.tripSource === "gps" ? "GPS calculated" : "Not available"} · {tripText}</small></span><button className="settings-reset" onClick={resetTrip}><RotateCcw/> Reset Trip</button></div>
            <div className="settings-row telemetry-setting"><span><b>Fuel range</b><small>OBD-II ECU · {rangeText}{obdLive ? "" : " · ECU not connected"}</small></span></div>
            <div className="settings-row telemetry-setting"><span><b>Average mileage</b><small>OBD-II ECU · {mileageText}{obdLive ? "" : " · ECU not connected"}</small></span></div>
          </section>
          <section className="settings-group"><h3>GPS & Vehicle</h3>
            <div className="settings-status"><span>GPS status</span><b>{gpsState.toUpperCase()}</b><small>{gpsMessage}</small></div>
          </section>
          <section className="settings-group"><h3>OBD-II adapter</h3>
            <div className="settings-status"><span>Connection status</span><b>{obdStateLabel(obdStatus.state)}</b><small>{obdStatus.message || (hasBridge ? "Select a paired Classic or Bluetooth LE ELM327 adapter." : "Native Bluetooth bridge is available only in the Android app.")}</small></div>
            <div className="settings-row telemetry-setting"><span><b>Adapter type</b><small>{obdStatus.transport ? transportLabel(obdStatus.transport) : selectedObd ? transportLabel(selectedObd.transport) : "Not selected"}</small></span></div>
            <div className="settings-row telemetry-setting"><span><b>Selected adapter</b><small>{obdStatus.adapterName && obdStatus.adapterAddress ? `${obdStatus.adapterName} · ${obdStatus.adapterAddress}` : selectedObd ? `${selectedObd.name} · ${selectedObd.address}` : "None selected"}</small></span></div>
            <div className="settings-row telemetry-setting"><span><b>ECU communication</b><small>{obdStatus.ecuStatus === "ok" ? "Responding" : obdStatus.ecuStatus === "no_response" ? "No valid ECU response" : obdStatus.ecuStatus === "error" ? "Error" : "Not checked"}{obdStatus.adapterId ? ` · ${obdStatus.adapterId}` : ""}{obdStatus.protocol ? ` · ${obdStatus.protocol}` : ""}</small></span></div>
            <div className="settings-row telemetry-setting"><span><b>Supported PIDs</b><small>{obdStatus.supportedPids.length > 0 ? describeSupportedPids(obdStatus.supportedPids) : "Not read yet"}</small></span></div>
            <div className="settings-row telemetry-setting"><span><b>Last ECU response</b><small>{obdLastResponse === null ? "No valid response yet" : `${new Date(obdLastResponse).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit", second:"2-digit", hour12:clockFormat === "12h"})} · ${obdStale ? "STALE" : "FRESH"}`}</small></span></div>
            {obdStatus.error && <div className="settings-status obd-error"><span>Connection error</span><b>ERROR</b><small>{obdStatus.error}</small></div>}
            <div className="settings-row telemetry-setting"><span><small>{obdConnected ? "Live ECU data is arriving." : "Reconnect uses only the selected adapter."}</small></span>
              <div className="settings-options">
                <button className="settings-reset" disabled={(!selectedObd && !obdStatus.adapterAddress) || obdBusy} onClick={reconnectObd}><RotateCcw/> Reconnect</button>
                <button className="settings-reset" disabled={obdStatus.state === "idle" || obdStatus.state === "disconnected"} onClick={disconnectObd}>Disconnect</button>
              </div>
            </div>
            {obdDevices.map(device => {
              const active = obdStatus.adapterAddress === device.address && obdStatus.transport === device.transport;
              const selected = selectedObdKey === adapterKey(device);
              return <div key={adapterKey(device)} className="settings-row telemetry-setting">
                <span><b>{device.name}{selected ? " · SELECTED" : ""}</b><small>{transportLabel(device.transport)} · {device.address}{device.paired ? " · Paired" : " · Bluetooth LE scan"}</small></span>
                <div className="settings-options">
                  <button className={selected ? "selected" : ""} onClick={() => selectObdAdapter(device)}>Select</button>
                  <button className="settings-reset" disabled={active && (obdBusy || obdConnected)} onClick={() => connectObdAdapter(device)}>{active && obdConnected ? "Connected" : active && obdBusy ? "Connecting…" : "Connect"}</button>
                </div>
              </div>;
            })}
            <div className="settings-row telemetry-setting"><span><small>{!hasBridge ? "Native Bluetooth bridge is available only in the Android app." : obdDevices.length === 0 ? "No paired adapters found. Pair a Classic ELM327 in Android Bluetooth settings, or scan for a Bluetooth LE adapter." : "Only the adapter you select here is used."}</small></span>
              <div className="settings-options">
                <button className="settings-reset" onClick={loadObdDevices}><RotateCcw/> Refresh</button>
                {obdScanning ? <button className="settings-reset" onClick={stopObdScan}>Stop scan</button> : <button className="settings-reset" onClick={startObdScan}>Scan BLE</button>}
              </div>
            </div>
            {obdScanMessage && <div className="settings-status"><span>Bluetooth LE scan</span><b>{obdScanning ? "SCANNING" : "IDLE"}</b><small>{obdScanMessage}</small></div>}
          </section>
          <section className="settings-group"><h3>Diagnostics</h3>
            <div className="settings-row telemetry-setting"><span><b>Diagnostic trouble codes</b><small>{obdStatus.dtcMessage || "Read stored codes from the ECU (Mode 03)."}</small></span>
              <div className="settings-options">
                <button className="settings-reset" disabled={!obdConnected || obdDtcBusy} onClick={() => void readDtcCodes()}>Read codes</button>
                <button className="settings-reset" disabled={!obdConnected || obdDtcBusy} onClick={() => void clearDtcCodes()}>Clear codes</button>
              </div>
            </div>
            {obdStatus.dtcCodes.map(entry => <div key={entry.code} className="settings-row telemetry-setting"><span><b>{entry.code}</b><small>{entry.description}</small></span></div>)}
            <div className="settings-row telemetry-setting"><span><small>Warning: clearing codes erases stored diagnostic information and freeze-frame data. Clear only after the fault is repaired.</small></span></div>
          </section>
          <section className="settings-group"><h3>Browser engine</h3>
            {browserEngine
              ? <div className="settings-status"><span>Bundled browser</span><b>{browserEngine.engine}</b><small>Version {browserEngine.version} · Build {browserEngine.build}. Bundled in KittaCarDeck. Web pages do not use Android System WebView.</small></div>
              : <div className="settings-status"><span>Bundled browser</span><b>{hasBridge ? "INFO UNAVAILABLE" : "ANDROID APP ONLY"}</b><small>{hasBridge ? "Browser engine information is not available." : "Browser engine information is available only in the Android app."}</small></div>}
          </section>
        </div>
       : null}
      {screen !== "Settings" && <button className="dialog-action" onClick={() => setScreen("Home")}>Return to Home</button>}
    </section>}
  </main>;
}
