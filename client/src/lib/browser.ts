// Pure helpers for the embedded GeckoView browser: safe address resolution,
// search URL building, and tab state management. The native BrowserActivity
// follows the same rules.

export type SearchEngine = "google" | "bing" | "duckduckgo";

export const DEFAULT_HOMEPAGE = "https://www.google.com";
export const MAX_BROWSER_TABS = 8;

const EXTERNAL_SCHEMES = ["tel:", "mailto:", "sms:", "geo:", "market:", "mappls:"];

export type AddressResult =
  | { type: "empty" }
  | { type: "url"; url: string }
  | { type: "search"; query: string; url: string }
  | { type: "external"; url: string };

export function isSearchEngine(value: unknown): value is SearchEngine {
  return value === "google" || value === "bing" || value === "duckduckgo";
}

export function buildSearchUrl(query: string, engine: SearchEngine = "google"): string {
  const encoded = encodeURIComponent(query.trim());
  if (engine === "bing") return `https://www.bing.com/search?q=${encoded}`;
  if (engine === "duckduckgo") return `https://duckduckgo.com/?q=${encoded}`;
  return `https://www.google.com/search?q=${encoded}`;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname.length > 0;
  } catch {
    return false;
  }
}

function looksLikeHost(value: string): boolean {
  if (/\s/.test(value)) return false;
  if (value === "localhost" || value.startsWith("localhost:")) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:\/.*)?$/.test(value)) return true;
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/.*)?$/i.test(value);
}

/**
 * Turns address-bar input into a safe navigation target.
 * - http/https URLs and plain hostnames become URLs.
 * - Allowed external Android schemes are returned for the native handler.
 * - Everything else (including javascript:, file:, content:, data:, intent:)
 *   becomes a search query and is never executed as a URL.
 */
export function resolveAddressInput(input: string, engine: SearchEngine = "google"): AddressResult {
  const text = input.trim();
  if (text.length === 0) return { type: "empty" };
  const schemeMatch = text.match(/^([a-z][a-z0-9+.-]*):/i);
  if (schemeMatch) {
    const scheme = `${schemeMatch[1].toLowerCase()}:`;
    if (scheme === "http:" || scheme === "https:") {
      return isHttpUrl(text) ? { type: "url", url: text } : { type: "search", query: text, url: buildSearchUrl(text, engine) };
    }
    if (EXTERNAL_SCHEMES.includes(scheme)) {
      return { type: "external", url: text };
    }
    if (looksLikeHost(text)) {
      const candidate = `https://${text}`;
      if (isHttpUrl(candidate)) return { type: "url", url: candidate };
    }
    return { type: "search", query: text, url: buildSearchUrl(text, engine) };
  }
  if (looksLikeHost(text)) {
    const candidate = `https://${text}`;
    if (isHttpUrl(candidate)) return { type: "url", url: candidate };
  }
  return { type: "search", query: text, url: buildSearchUrl(text, engine) };
}

export function isSafeWebUrl(value: string): boolean {
  return isHttpUrl(value.trim());
}

export type BrowserTab = {
  id: string;
  url: string;
  title: string;
};

export type BrowserState = {
  tabs: BrowserTab[];
  activeTabId: string;
};

function nextTabId(tabs: BrowserTab[]): string {
  let max = 0;
  for (const tab of tabs) {
    const match = tab.id.match(/^tab-(\d+)$/);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `tab-${max + 1}`;
}

export function createBrowserState(homepage: string = DEFAULT_HOMEPAGE): BrowserState {
  const first: BrowserTab = { id: "tab-1", url: homepage, title: "" };
  return { tabs: [first], activeTabId: first.id };
}

export function openBrowserTab(
  state: BrowserState,
  url: string = DEFAULT_HOMEPAGE,
  makeActive: boolean = true,
): BrowserState {
  if (state.tabs.length >= MAX_BROWSER_TABS) return state;
  const tab: BrowserTab = { id: nextTabId(state.tabs), url, title: "" };
  return {
    tabs: [...state.tabs, tab],
    activeTabId: makeActive ? tab.id : state.activeTabId,
  };
}

export function switchBrowserTab(state: BrowserState, tabId: string): BrowserState {
  if (!state.tabs.some(tab => tab.id === tabId)) return state;
  return { ...state, activeTabId: tabId };
}

export function updateBrowserTab(
  state: BrowserState,
  tabId: string,
  patch: Partial<Pick<BrowserTab, "url" | "title">>,
): BrowserState {
  let changed = false;
  const tabs = state.tabs.map(tab => {
    if (tab.id !== tabId) return tab;
    changed = true;
    return { ...tab, ...patch };
  });
  return changed ? { ...state, tabs } : state;
}

export function closeBrowserTab(
  state: BrowserState,
  tabId: string,
  homepage: string = DEFAULT_HOMEPAGE,
): BrowserState {
  const index = state.tabs.findIndex(tab => tab.id === tabId);
  if (index === -1) return state;
  const tabs = state.tabs.filter(tab => tab.id !== tabId);
  if (tabs.length === 0) return createBrowserState(homepage);
  if (state.activeTabId !== tabId) return { ...state, tabs };
  const nextActive = tabs[Math.min(index, tabs.length - 1)];
  return { tabs, activeTabId: nextActive.id };
}

export function cycleBrowserTab(state: BrowserState, direction: 1 | -1): BrowserState {
  if (state.tabs.length < 2) return state;
  const index = state.tabs.findIndex(tab => tab.id === state.activeTabId);
  if (index === -1) return state;
  const next = (index + direction + state.tabs.length) % state.tabs.length;
  return { ...state, activeTabId: state.tabs[next].id };
}

export function serializeBrowserState(state: BrowserState): string {
  return JSON.stringify({
    activeTabId: state.activeTabId,
    tabs: state.tabs
      .filter(tab => isSafeWebUrl(tab.url))
      .map(tab => ({ id: tab.id, url: tab.url, title: tab.title })),
  });
}

export function restoreBrowserState(json: string | null, homepage: string = DEFAULT_HOMEPAGE): BrowserState {
  if (!json) return createBrowserState(homepage);
  try {
    const value: unknown = JSON.parse(json);
    if (value === null || typeof value !== "object" || Array.isArray(value)) return createBrowserState(homepage);
    const record = value as Record<string, unknown>;
    const rawTabs = Array.isArray(record.tabs) ? record.tabs : [];
    const seen = new Set<string>();
    const tabs: BrowserTab[] = [];
    for (const raw of rawTabs) {
      if (tabs.length >= MAX_BROWSER_TABS) break;
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) continue;
      const entry = raw as Record<string, unknown>;
      const url = typeof entry.url === "string" ? entry.url.trim() : "";
      if (!isSafeWebUrl(url)) continue;
      let id = typeof entry.id === "string" && /^tab-\d+$/.test(entry.id) ? entry.id : nextTabId(tabs);
      if (seen.has(id)) id = nextTabId(tabs);
      seen.add(id);
      tabs.push({
        id,
        url,
        title: typeof entry.title === "string" ? entry.title : "",
      });
    }
    if (tabs.length === 0) return createBrowserState(homepage);
    const requested = typeof record.activeTabId === "string" ? record.activeTabId : "";
    const activeTabId = tabs.some(tab => tab.id === requested) ? requested : tabs[0].id;
    return { tabs, activeTabId };
  } catch {
    return createBrowserState(homepage);
  }
}
