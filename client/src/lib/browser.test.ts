import { describe, expect, it } from "vitest";
import {
  buildSearchUrl,
  closeBrowserTab,
  createBrowserState,
  cycleBrowserTab,
  DEFAULT_HOMEPAGE,
  MAX_BROWSER_TABS,
  openBrowserTab,
  resolveAddressInput,
  restoreBrowserState,
  serializeBrowserState,
  switchBrowserTab,
  updateBrowserTab,
} from "./browser";

describe("browser address normalization", () => {
  it("accepts http and https URLs", () => {
    expect(resolveAddressInput("https://example.com/path?q=1")).toEqual({ type: "url", url: "https://example.com/path?q=1" });
    expect(resolveAddressInput("  http://example.com  ")).toEqual({ type: "url", url: "http://example.com" });
  });

  it("adds https to plain host names", () => {
    expect(resolveAddressInput("example.com")).toEqual({ type: "url", url: "https://example.com" });
    expect(resolveAddressInput("www.example.com/page")).toEqual({ type: "url", url: "https://www.example.com/page" });
    expect(resolveAddressInput("localhost:3000")).toEqual({ type: "url", url: "https://localhost:3000" });
    expect(resolveAddressInput("192.168.1.10")).toEqual({ type: "url", url: "https://192.168.1.10" });
  });

  it("turns plain text into a search query", () => {
    expect(resolveAddressInput("car dashboard")).toEqual({
      type: "search",
      query: "car dashboard",
      url: "https://www.google.com/search?q=car%20dashboard",
    });
    expect(resolveAddressInput("weather", "bing").url).toBe("https://www.bing.com/search?q=weather");
    expect(resolveAddressInput("news", "duckduckgo").url).toBe("https://duckduckgo.com/?q=news");
  });

  it("returns allowed external Android schemes and blocks dangerous schemes", () => {
    expect(resolveAddressInput("tel:+911234567890")).toEqual({ type: "external", url: "tel:+911234567890" });
    expect(resolveAddressInput("mailto:test@example.com")).toEqual({ type: "external", url: "mailto:test@example.com" });
    expect(resolveAddressInput("mappls://navigation?places=1,2")).toEqual({ type: "external", url: "mappls://navigation?places=1,2" });
    expect(resolveAddressInput("javascript:alert(1)").type).toBe("search");
    expect(resolveAddressInput("file:///etc/passwd").type).toBe("search");
    expect(resolveAddressInput("content://secret").type).toBe("search");
    expect(resolveAddressInput("data:text/html,<h1>x</h1>").type).toBe("search");
    expect(resolveAddressInput("intent://scan/#Intent;scheme=zxing;end").type).toBe("search");
    expect(resolveAddressInput("   ")).toEqual({ type: "empty" });
  });

  it("builds search URLs for every supported engine", () => {
    expect(buildSearchUrl("a b")).toBe("https://www.google.com/search?q=a%20b");
    expect(buildSearchUrl("a b", "bing")).toBe("https://www.bing.com/search?q=a%20b");
    expect(buildSearchUrl("a b", "duckduckgo")).toBe("https://duckduckgo.com/?q=a%20b");
  });
});

describe("browser tab state", () => {
  it("creates a tab with the homepage", () => {
    const state = createBrowserState();
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0]).toEqual({ id: "tab-1", url: DEFAULT_HOMEPAGE, title: "" });
    expect(state.activeTabId).toBe("tab-1");
  });

  it("opens, switches, updates, and closes tabs", () => {
    let state = createBrowserState();
    state = openBrowserTab(state, "https://example.com");
    expect(state.tabs).toHaveLength(2);
    expect(state.activeTabId).toBe("tab-2");
    state = updateBrowserTab(state, "tab-2", { title: "Example" });
    expect(state.tabs[1].title).toBe("Example");
    state = switchBrowserTab(state, "tab-1");
    expect(state.activeTabId).toBe("tab-1");
    state = closeBrowserTab(state, "tab-1");
    expect(state.tabs.map(tab => tab.id)).toEqual(["tab-2"]);
    expect(state.activeTabId).toBe("tab-2");
  });

  it("creates a fresh homepage tab when the last tab is closed", () => {
    const state = closeBrowserTab(createBrowserState(), "tab-1");
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0].url).toBe(DEFAULT_HOMEPAGE);
    expect(state.activeTabId).toBe(state.tabs[0].id);
  });

  it("caps the number of tabs", () => {
    let state = createBrowserState();
    for (let i = 0; i < MAX_BROWSER_TABS + 3; i += 1) {
      state = openBrowserTab(state, `https://example.com/${i}`);
    }
    expect(state.tabs).toHaveLength(MAX_BROWSER_TABS);
  });

  it("cycles between tabs and ignores unknown ids", () => {
    let state = openBrowserTab(createBrowserState(), "https://example.com");
    state = cycleBrowserTab(state, 1);
    expect(state.activeTabId).toBe("tab-1");
    state = cycleBrowserTab(state, -1);
    expect(state.activeTabId).toBe("tab-2");
    expect(switchBrowserTab(state, "missing")).toBe(state);
    expect(closeBrowserTab(state, "missing")).toBe(state);
  });
});

describe("browser state restoration", () => {
  it("serializes http/https tabs and restores them", () => {
    let state = createBrowserState("https://start.example");
    state = openBrowserTab(state, "https://example.com/a");
    state = updateBrowserTab(state, "tab-2", { title: "Example A" });
    state = openBrowserTab(state, "javascript:alert(1)");
    state = switchBrowserTab(state, "tab-2");
    const saved = serializeBrowserState(state);
    const restored = restoreBrowserState(saved);
    expect(restored.tabs).toEqual([
      { id: "tab-1", url: "https://start.example", title: "" },
      { id: "tab-2", url: "https://example.com/a", title: "Example A" },
    ]);
    expect(restored.activeTabId).toBe("tab-2");
  });

  it("falls back to the homepage for invalid or unsafe saved data", () => {
    expect(restoreBrowserState(null).tabs[0].url).toBe(DEFAULT_HOMEPAGE);
    expect(restoreBrowserState("not json").tabs[0].url).toBe(DEFAULT_HOMEPAGE);
    expect(restoreBrowserState(JSON.stringify({ tabs: [{ url: "file:///etc/passwd" }] })).tabs[0].url).toBe(DEFAULT_HOMEPAGE);
    const restored = restoreBrowserState(JSON.stringify({
      activeTabId: "tab-9",
      tabs: [
        { id: "tab-1", url: "https://a.example", title: "A" },
        { id: "tab-1", url: "https://b.example", title: "B" },
      ],
    }));
    expect(restored.tabs.map(tab => tab.id)).toEqual(["tab-1", "tab-2"]);
    expect(restored.activeTabId).toBe("tab-1");
  });
});
