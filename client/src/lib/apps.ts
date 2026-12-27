// Helpers for the native Android app drawer. The native side enumerates
// launchable activities and returns JSON; this module validates and filters it.

export type InstalledApp = {
  packageName: string;
  activityName: string;
  label: string;
  icon: string;
};

export type AppLaunchResult = {
  ok: boolean;
  packageName: string;
  message: string;
};

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function parseInstalledApps(json: string): InstalledApp[] {
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const apps: InstalledApp[] = [];
    for (const item of value) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
      const entry = item as Record<string, unknown>;
      const packageName = asString(entry.packageName).trim();
      const activityName = asString(entry.activityName).trim();
      if (packageName.length === 0) continue;
      const key = `${packageName}/${activityName}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const label = asString(entry.label).trim();
      const icon = asString(entry.icon);
      apps.push({
        packageName,
        activityName,
        label: label.length > 0 ? label : packageName,
        icon: icon.startsWith("data:image/") ? icon : "",
      });
    }
    apps.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" })
      || a.packageName.localeCompare(b.packageName)
      || a.activityName.localeCompare(b.activityName));
    return apps;
  } catch {
    return [];
  }
}

export function filterInstalledApps(apps: InstalledApp[], query: string): InstalledApp[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return apps;
  return apps.filter(app => app.label.toLowerCase().includes(needle) || app.packageName.toLowerCase().includes(needle));
}

/**
 * Finds the best app for a feature by matching labels and package names against
 * keywords. No package names are hardcoded; the TS7 environment is discovered at
 * runtime from the installed launcher activities.
 */
export function findAppByKeywords(apps: InstalledApp[], keywords: string[]): InstalledApp | null {
  const needles = keywords.map(keyword => keyword.trim().toLowerCase()).filter(keyword => keyword.length > 0);
  if (needles.length === 0) return null;
  let best: InstalledApp | null = null;
  let bestScore = 0;
  for (const app of apps) {
    const label = app.label.toLowerCase();
    const pkg = app.packageName.toLowerCase();
    let score = 0;
    for (const needle of needles) {
      if (label === needle) score = Math.max(score, 100);
      else if (label.startsWith(needle)) score = Math.max(score, 70);
      else if (label.includes(needle)) score = Math.max(score, 50);
      const pkgSegment = pkg.split(".").pop() ?? "";
      if (pkgSegment === needle) score = Math.max(score, 60);
      else if (pkg.includes(needle)) score = Math.max(score, 30);
    }
    if (score > bestScore) {
      bestScore = score;
      best = app;
    }
  }
  return best;
}

export function parseAppLaunchResult(json: string): AppLaunchResult {
  try {
    const value: unknown = JSON.parse(json);
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return { ok: false, packageName: "", message: "Could not open the app." };
    }
    const entry = value as Record<string, unknown>;
    const ok = entry.ok === true;
    return {
      ok,
      packageName: asString(entry.packageName),
      message: asString(entry.message) || (ok ? "App opened." : "Could not open the app."),
    };
  } catch {
    return { ok: false, packageName: "", message: "Could not open the app." };
  }
}
