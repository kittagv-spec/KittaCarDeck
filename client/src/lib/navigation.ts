// External navigation helpers. KittaCarDeck never embeds a map SDK; it only
// builds a deep link or URL and asks the Android shell to open the chosen app.

export type NavigationAppId = "googleMaps" | "mappls";

export type NavigationAvailability = {
  id: NavigationAppId;
  name: string;
  packageName: string;
  installed: boolean;
};

export type NavigationLaunchResult = {
  ok: boolean;
  app: NavigationAppId | string;
  message: string;
};

export type GpsCoords = { latitude: number; longitude: number };

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asBoolean(value: unknown): boolean {
  return value === true;
}

export function parseNavigationAvailability(json: string): NavigationAvailability[] {
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    const result: NavigationAvailability[] = [];
    for (const item of value) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
      const entry = item as Record<string, unknown>;
      const id = entry.id;
      if (id !== "googleMaps" && id !== "mappls") continue;
      result.push({
        id,
        name: typeof entry.name === "string" && entry.name.trim().length > 0 ? entry.name.trim() : id,
        packageName: asString(entry.packageName),
        installed: asBoolean(entry.installed),
      });
    }
    return result;
  } catch {
    return [];
  }
}

export function parseNavigationLaunchResult(json: string): NavigationLaunchResult {
  try {
    const value: unknown = JSON.parse(json);
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return { ok: false, app: "", message: "Navigation launch failed." };
    }
    const entry = value as Record<string, unknown>;
    return {
      ok: asBoolean(entry.ok),
      app: asString(entry.app),
      message: asString(entry.message) || (asBoolean(entry.ok) ? "Navigation app opened." : "Navigation launch failed."),
    };
  } catch {
    return { ok: false, app: "", message: "Navigation launch failed." };
  }
}

export function parseLatLng(value: string): { latitude: number; longitude: number } | null {
  const match = value.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

export function buildGoogleMapsUrl(destination: string, origin: GpsCoords | null): string {
  const trimmed = destination.trim();
  if (trimmed.length === 0) {
    if (origin) return `https://www.google.com/maps/@${origin.latitude},${origin.longitude},15z`;
    return "https://www.google.com/maps";
  }
  const params = new URLSearchParams();
  params.set("api", "1");
  if (origin) params.set("origin", `${origin.latitude},${origin.longitude}`);
  params.set("destination", trimmed);
  params.set("travelmode", "driving");
  params.set("dir_action", "navigate");
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function buildMapplsUrl(destination: string, origin: GpsCoords | null): string {
  const trimmed = destination.trim();
  const coords = parseLatLng(trimmed);
  if (coords) {
    const label = encodeURIComponent(trimmed);
    return `mappls://navigation?places=${coords.latitude},${coords.longitude},${label}&isNav=true&mode=driving`;
  }
  if (trimmed.length === 0) {
    if (origin) return `https://mappls.com/@${origin.latitude},${origin.longitude}`;
    return "https://mappls.com";
  }
  if (origin) {
    return `https://mappls.com/direction?places=${origin.latitude},${origin.longitude};${encodeURIComponent(trimmed)}`;
  }
  return `https://mappls.com/direction?places=${encodeURIComponent(trimmed)}`;
}
