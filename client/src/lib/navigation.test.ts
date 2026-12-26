import { describe, expect, it } from "vitest";
import {
  buildGoogleMapsUrl,
  buildMapplsUrl,
  parseLatLng,
  parseNavigationAvailability,
  parseNavigationLaunchResult,
} from "./navigation";

describe("navigation availability parsing", () => {
  it("reads installed flags for Google Maps and Mappls", () => {
    expect(parseNavigationAvailability(JSON.stringify([
      { id: "googleMaps", name: "Google Maps", packageName: "com.google.android.apps.maps", installed: true },
      { id: "mappls", name: "Mappls", packageName: "com.mmi.maps", installed: false },
    ]))).toEqual([
      { id: "googleMaps", name: "Google Maps", packageName: "com.google.android.apps.maps", installed: true },
      { id: "mappls", name: "Mappls", packageName: "com.mmi.maps", installed: false },
    ]);
  });

  it("ignores unknown apps and malformed payloads", () => {
    expect(parseNavigationAvailability(JSON.stringify([
      { id: "other", installed: true },
      { id: "googleMaps", installed: "yes" },
      null,
    ]))).toEqual([
      { id: "googleMaps", name: "googleMaps", packageName: "", installed: false },
    ]);
    expect(parseNavigationAvailability("not json")).toEqual([]);
    expect(parseNavigationAvailability("{}")).toEqual([]);
  });

  it("parses launch results and falls back on bad input", () => {
    expect(parseNavigationLaunchResult(JSON.stringify({ ok: true, app: "googleMaps", message: "Opened" })))
      .toEqual({ ok: true, app: "googleMaps", message: "Opened" });
    expect(parseNavigationLaunchResult(JSON.stringify({ ok: false, app: "mappls", message: "Mappls is not installed." })))
      .toEqual({ ok: false, app: "mappls", message: "Mappls is not installed." });
    expect(parseNavigationLaunchResult("bad").ok).toBe(false);
    expect(parseNavigationLaunchResult("[]").ok).toBe(false);
  });
});

describe("Google Maps URL construction", () => {
  it("builds a driving navigation URL with origin and destination", () => {
    const url = buildGoogleMapsUrl("12.9716,77.5946", { latitude: 12.9, longitude: 77.5 });
    expect(url).toBe("https://www.google.com/maps/dir/?api=1&origin=12.9%2C77.5&destination=12.9716%2C77.5946&travelmode=driving&dir_action=navigate");
  });

  it("builds a destination search URL without GPS origin", () => {
    const url = buildGoogleMapsUrl("MG Road Metro Station", null);
    expect(url).toBe("https://www.google.com/maps/dir/?api=1&destination=MG+Road+Metro+Station&travelmode=driving&dir_action=navigate");
  });

  it("opens the current location or Maps home when destination is empty", () => {
    expect(buildGoogleMapsUrl("", { latitude: 12.9, longitude: 77.5 }))
      .toBe("https://www.google.com/maps/@12.9,77.5,15z");
    expect(buildGoogleMapsUrl("   ", null)).toBe("https://www.google.com/maps");
  });
});

describe("Mappls URL construction", () => {
  it("builds the documented navigation deep link for coordinates", () => {
    const url = buildMapplsUrl("12.9716,77.5946", { latitude: 12.9, longitude: 77.5 });
    expect(url).toBe("mappls://navigation?places=12.9716,77.5946,12.9716%2C77.5946&isNav=true&mode=driving");
  });

  it("builds a directions URL for a destination name with origin", () => {
    const url = buildMapplsUrl("MG Road Metro Station", { latitude: 12.9, longitude: 77.5 });
    expect(url).toBe("https://mappls.com/direction?places=12.9,77.5;MG%20Road%20Metro%20Station");
  });

  it("builds a directions URL without origin and a home URL when empty", () => {
    expect(buildMapplsUrl("MG Road", null)).toBe("https://mappls.com/direction?places=MG%20Road");
    expect(buildMapplsUrl("", { latitude: 12.9, longitude: 77.5 })).toBe("https://mappls.com/@12.9,77.5");
    expect(buildMapplsUrl("", null)).toBe("https://mappls.com");
  });
});

describe("coordinate parsing", () => {
  it("accepts valid latitude,longitude pairs", () => {
    expect(parseLatLng("12.9716, 77.5946")).toEqual({ latitude: 12.9716, longitude: 77.5946 });
    expect(parseLatLng("-33.8688,151.2093")).toEqual({ latitude: -33.8688, longitude: 151.2093 });
  });

  it("rejects names and out-of-range coordinates", () => {
    expect(parseLatLng("MG Road")).toBeNull();
    expect(parseLatLng("91,77")).toBeNull();
    expect(parseLatLng("12,181")).toBeNull();
    expect(parseLatLng("")).toBeNull();
  });
});
