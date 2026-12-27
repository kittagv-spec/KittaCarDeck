import { describe, expect, it } from "vitest";
import {
  filterInstalledApps,
  findAppByKeywords,
  parseAppLaunchResult,
  parseInstalledApps,
  type InstalledApp,
} from "./apps";

const apps: InstalledApp[] = [
  { packageName: "com.google.android.youtube", activityName: ".Home", label: "YouTube", icon: "data:image/png;base64,AAA" },
  { packageName: "com.example.fm", activityName: ".Radio", label: "FM Radio", icon: "" },
  { packageName: "com.android.settings", activityName: ".Settings", label: "Settings", icon: "https://evil.example/icon.png" },
  { packageName: "com.example.maps", activityName: ".Maps", label: "Maps", icon: "" },
];

describe("installed app parsing", () => {
  it("parses valid apps, drops duplicates and unsafe icons, and sorts by label", () => {
    const parsed = parseInstalledApps(JSON.stringify([
      { packageName: "com.b.app", activityName: ".Main", label: "Beta", icon: "data:image/png;base64,BBB" },
      { packageName: "com.a.app", activityName: ".Main", label: "alpha", icon: "javascript:alert(1)" },
      { packageName: "com.b.app", activityName: ".Main", label: "Duplicate", icon: "" },
      { packageName: "", activityName: ".Main", label: "No package", icon: "" },
      null,
    ]));
    expect(parsed).toEqual([
      { packageName: "com.a.app", activityName: ".Main", label: "alpha", icon: "" },
      { packageName: "com.b.app", activityName: ".Main", label: "Beta", icon: "data:image/png;base64,BBB" },
    ]);
  });

  it("keeps two launcher activities from the same package", () => {
    const parsed = parseInstalledApps(JSON.stringify([
      { packageName: "com.tw.launcher", activityName: ".Radio", label: "Radio", icon: "" },
      { packageName: "com.tw.launcher", activityName: ".Music", label: "Music", icon: "" },
    ]));
    expect(parsed.map(app => app.label)).toEqual(["Music", "Radio"]);
  });

  it("returns an empty list for malformed input", () => {
    expect(parseInstalledApps("not json")).toEqual([]);
    expect(parseInstalledApps("{}")).toEqual([]);
  });
});

describe("app drawer filtering", () => {
  it("filters by label or package name, case-insensitively", () => {
    expect(filterInstalledApps(apps, "you").map(app => app.label)).toEqual(["YouTube"]);
    expect(filterInstalledApps(apps, "EXAMPLE").map(app => app.label)).toEqual(["FM Radio", "Maps"]);
    expect(filterInstalledApps(apps, "  ").length).toBe(4);
    expect(filterInstalledApps(apps, "missing")).toEqual([]);
  });
});

describe("feature app discovery", () => {
  it("prefers an exact label match over a package match", () => {
    const found = findAppByKeywords(apps, ["radio", "fm"]);
    expect(found?.label).toBe("FM Radio");
    expect(findAppByKeywords(apps, ["youtube"])?.packageName).toBe("com.google.android.youtube");
  });

  it("returns null when no app matches and for empty keywords", () => {
    expect(findAppByKeywords(apps, ["bluetooth", "bt"])).toBeNull();
    expect(findAppByKeywords(apps, [])).toBeNull();
  });
});

describe("app launch result parsing", () => {
  it("parses success and failure results", () => {
    expect(parseAppLaunchResult(JSON.stringify({ ok: true, packageName: "com.a", message: "App opened." })))
      .toEqual({ ok: true, packageName: "com.a", message: "App opened." });
    const failed = parseAppLaunchResult(JSON.stringify({ ok: false, packageName: "com.b", message: "Cannot open." }));
    expect(failed).toEqual({ ok: false, packageName: "com.b", message: "Cannot open." });
    expect(parseAppLaunchResult("bad").ok).toBe(false);
    expect(parseAppLaunchResult("[]").ok).toBe(false);
  });
});
