// Helpers for the bundled GeckoView browser engine. BrowserActivity.java exposes
// engine metadata to the dashboard and reports errors with the same GeckoView
// category values used here.

export type BrowserEngineInfo = {
  engine: string;
  version: string;
  build: string;
  independent: boolean;
};

/** GeckoView WebRequestError.ERROR_CATEGORY_* values. */
export const BROWSER_ERROR_CATEGORY = {
  UNKNOWN: 1,
  SECURITY: 2,
  NETWORK: 3,
  CONTENT: 4,
  URI: 5,
  PROXY: 6,
  SAFEBROWSING: 7,
} as const;

export type BrowserErrorInfo = {
  sslFailure: boolean;
  message: string;
  retryAllowed: boolean;
  /** Certificate errors are always terminal in the app; no bypass exists. */
  canBypassCertificate: false;
};

export function parseBrowserEngineInfo(json: string): BrowserEngineInfo | null {
  try {
    const value: unknown = JSON.parse(json);
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
    const entry = value as Record<string, unknown>;
    if (entry.ok !== true) return null;
    if (entry.independent !== true || entry.systemWebViewUsed === true) return null;
    const engine = typeof entry.engine === "string" ? entry.engine.trim() : "";
    const version = typeof entry.version === "string" ? entry.version.trim() : "";
    const build = typeof entry.build === "string" ? entry.build.trim() : "";
    if (engine.length === 0 || engine.length > 80) return null;
    if (!/^\d+(?:\.\d+){1,3}$/.test(version)) return null;
    if (build.length === 0 || build.length > 80) return null;
    return { engine, version, build, independent: true };
  } catch {
    return null;
  }
}

export function describeBrowserError(category: number): BrowserErrorInfo {
  if (category === BROWSER_ERROR_CATEGORY.SECURITY) {
    return {
      sslFailure: true,
      message: "Secure connection failed. The site certificate is not trusted.",
      retryAllowed: true,
      canBypassCertificate: false,
    };
  }
  let message = "Could not load the page.";
  if (category === BROWSER_ERROR_CATEGORY.NETWORK) {
    message = "Could not load the page. Check the network connection.";
  } else if (category === BROWSER_ERROR_CATEGORY.URI) {
    message = "Could not load the page. The address is not valid.";
  } else if (category === BROWSER_ERROR_CATEGORY.SAFEBROWSING) {
    message = "This site was blocked for your safety.";
  } else if (category === BROWSER_ERROR_CATEGORY.CONTENT) {
    message = "The page could not be displayed.";
  }
  return { sslFailure: false, message, retryAllowed: true, canBypassCertificate: false };
}
