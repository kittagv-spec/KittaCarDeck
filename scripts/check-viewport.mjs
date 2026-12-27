// Viewport check for the KittaCarDeck dashboard at 1024x600 and 800x480.
// Uses an installed Chromium-based browser (Edge or Chrome) in headless mode.
// Usage: node scripts/check-viewport.mjs [url]
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const url = process.argv[2] || "http://127.0.0.1:4173/";
const sizes = [
  { width: 1024, height: 600, name: "1024x600" },
  { width: 800, height: 480, name: "800x480" },
];
const browserCandidates = [
  process.env.BROWSER_PATH,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
].filter(Boolean);
const browserPath = browserCandidates.find(candidate => existsSync(candidate));
if (!browserPath) {
  console.error("No Chromium-based browser found. Set BROWSER_PATH.");
  process.exit(2);
}

const profile = mkdtempSync(path.join(tmpdir(), "kittadeck-viewport-"));
const port = 9333;
const browser = spawn(browserPath, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=1024,600", "about:blank",
], { stdio: "ignore" });

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitForDebugger() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return;
    } catch { /* keep waiting */ }
    await sleep(250);
  }
  throw new Error("Browser debugger did not start.");
}

async function main() {
  await waitForDebugger();
  const targetRes = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
  const target = await targetRes.json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });

  await send("Page.enable");
  await send("Runtime.enable");
  await sleep(1500);

  let failed = false;
  for (const size of sizes) {
    await send("Emulation.setDeviceMetricsOverride", {
      width: size.width, height: size.height, deviceScaleFactor: 1, mobile: false,
    });
    await sleep(700);
    const expression = `(() => {
      const vw = window.innerWidth, vh = window.innerHeight;
      const doc = document.documentElement;
      const boxes = [".top-status", ".brand", ".status-icons", ".status-date", ".side-hotspots", ".speed-panel",
        ".telemetry-overlay", ".weather-card", ".music-card", ".maps-card", ".dock-hotspots", ".gps-toast"];
      const rects = {};
      const outside = [];
      for (const selector of boxes) {
        const el = document.querySelector(selector);
        if (!el) { outside.push(selector + " missing"); continue; }
        const r = el.getBoundingClientRect();
        rects[selector] = { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
        if (r.left < -0.5 || r.right > vw + 0.5 || r.top < -0.5 || r.bottom > vh + 0.5) {
          outside.push(selector + " outside viewport");
        }
      }
      const brand = rects[".brand"], icons = rects[".status-icons"];
      const brandStatusOverlap = brand && icons ? brand.right > icons.left + 0.5 : false;
      const header = rects[".top-status"], side = rects[".side-hotspots"];
      const headerSideOverlap = header && side ? header.bottom > side.top + 0.5 && header.left < side.right && header.right > side.left : false;
      const visible = [...document.querySelectorAll(".kittadeck-screen *")].filter(el => {
        if (el.closest(".vehicle-stage, .app-drawer") || el.classList.contains("dialog-action")) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      const overflowing = visible.filter(el => {
        const r = el.getBoundingClientRect();
        return r.left < -0.5 || r.right > vw + 0.5;
      }).slice(0, 8).map(el => el.className || el.tagName);
      return {
        viewport: { vw, vh },
        scroll: { htmlScrollWidth: doc.scrollWidth, bodyScrollWidth: document.body.scrollWidth, htmlClientWidth: doc.clientWidth },
        outside, brandStatusOverlap, headerSideOverlap,
        brandText: document.querySelector(".brand-vehicle")?.textContent,
        brandTextClipped: (() => { const el = document.querySelector(".brand-vehicle"); return el ? el.scrollWidth > el.clientWidth + 1 : false; })(),
        overflowing, rects,
      };
    })()`;
    const { result } = await send("Runtime.evaluate", { expression, returnByValue: true });
    const data = result.value;
    const shot = await send("Page.captureScreenshot", { format: "png" });
    const shotPath = path.join(tmpdir(), `kittadeck-${size.name}.png`);
    writeFileSync(shotPath, Buffer.from(shot.data, "base64"));
    const noScroll = data.scroll.htmlScrollWidth <= size.width && data.scroll.bodyScrollWidth <= size.width;
    const ok = noScroll && data.outside.length === 0 && !data.brandStatusOverlap && !data.headerSideOverlap
      && data.overflowing.length === 0 && !data.brandTextClipped;
    if (!ok) failed = true;
    console.log(JSON.stringify({ size: size.name, ok, screenshot: shotPath, ...data }, null, 2));
  }
  socket.close();
  if (failed) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => { browser.kill(); try { rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ } });
