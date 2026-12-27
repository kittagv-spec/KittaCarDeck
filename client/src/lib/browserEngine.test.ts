import { describe, expect, it } from "vitest";
import {
  BROWSER_ERROR_CATEGORY,
  describeBrowserError,
  parseBrowserEngineInfo,
} from "./browserEngine";

describe("browser engine metadata", () => {
  it("parses the bundled GeckoView engine information", () => {
    const info = parseBrowserEngineInfo(JSON.stringify({
      ok: true,
      engine: "Mozilla GeckoView",
      version: "162.0.2",
      build: "162.0.20261218144139",
      independent: true,
      systemWebViewUsed: false,
    }));
    expect(info).toEqual({
      engine: "Mozilla GeckoView",
      version: "162.0.2",
      build: "162.0.20261218144139",
      independent: true,
    });
  });

  it("rejects malformed, missing, or system-WebView-backed engine information", () => {
    expect(parseBrowserEngineInfo("not json")).toBeNull();
    expect(parseBrowserEngineInfo("{}")).toBeNull();
    expect(parseBrowserEngineInfo(JSON.stringify({ ok: false }))).toBeNull();
    expect(parseBrowserEngineInfo(JSON.stringify({
      ok: true, engine: "Mozilla GeckoView", version: "162.0.2", build: "1", independent: false,
    }))).toBeNull();
    expect(parseBrowserEngineInfo(JSON.stringify({
      ok: true, engine: "Mozilla GeckoView", version: "162.0.2", build: "1", independent: true, systemWebViewUsed: true,
    }))).toBeNull();
    expect(parseBrowserEngineInfo(JSON.stringify({
      ok: true, engine: "", version: "162.0.2", build: "1", independent: true,
    }))).toBeNull();
    expect(parseBrowserEngineInfo(JSON.stringify({
      ok: true, engine: "Mozilla GeckoView", version: "latest", build: "1", independent: true,
    }))).toBeNull();
  });
});

describe("browser error handling", () => {
  it("treats certificate and TLS failures as terminal SSL errors with no bypass", () => {
    const error = describeBrowserError(BROWSER_ERROR_CATEGORY.SECURITY);
    expect(error.sslFailure).toBe(true);
    expect(error.message).toContain("certificate");
    expect(error.retryAllowed).toBe(true);
    expect(error.canBypassCertificate).toBe(false);
  });

  it("gives retryable messages for network, address, content, and safety errors", () => {
    for (const category of [
      BROWSER_ERROR_CATEGORY.UNKNOWN,
      BROWSER_ERROR_CATEGORY.NETWORK,
      BROWSER_ERROR_CATEGORY.CONTENT,
      BROWSER_ERROR_CATEGORY.URI,
      BROWSER_ERROR_CATEGORY.PROXY,
      BROWSER_ERROR_CATEGORY.SAFEBROWSING,
    ]) {
      const error = describeBrowserError(category);
      expect(error.sslFailure).toBe(false);
      expect(error.retryAllowed).toBe(true);
      expect(error.canBypassCertificate).toBe(false);
      expect(error.message.length).toBeGreaterThan(10);
    }
    expect(describeBrowserError(BROWSER_ERROR_CATEGORY.SAFEBROWSING).message).toContain("blocked");
  });
});
