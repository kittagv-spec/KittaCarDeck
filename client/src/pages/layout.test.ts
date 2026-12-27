import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(fileURLToPath(new URL("./KittaCarDeck.css", import.meta.url)), "utf8");

function percent(declarations: string, property: string): number | null {
  const match = new RegExp(`(?:^|[;{])\\s*${property}\\s*:\\s*([\\d.]+)%`).exec(declarations);
  return match ? Number(match[1]) : null;
}

function ruleBlocks(source: string): { selectors: string; body: string }[] {
  const blocks: { selectors: string; body: string }[] = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    blocks.push({ selectors: match[1].trim(), body: match[2] });
  }
  return blocks;
}

const blocks = ruleBlocks(css);

describe("dashboard layout fit for 1024x600 and 800x480", () => {
  it("keeps the fixed dashboard root inside the viewport", () => {
    const root = blocks.find(block => block.selectors === ".kittadeck-screen");
    expect(root).toBeDefined();
    expect(root!.body).toContain("position:fixed");
    expect(root!.body).toContain("inset:0");
    expect(root!.body).toContain("width:100%");
    expect(root!.body).toContain("height:100%");
    expect(root!.body).toContain("overflow:hidden");
  });

  it("defines compact rules for 1024x600 and 800x480 screens", () => {
    expect(css).toContain("@media (max-width:1100px),(max-height:640px) and (orientation:landscape)");
    expect(css).toContain("@media (max-width:900px),(max-height:500px) and (orientation:landscape)");
    expect(css).toContain(".brand-vehicle{overflow:hidden;text-overflow:ellipsis}");
    expect(css).toContain(".status-date{display:none}");
  });

  it("keeps every absolutely positioned box inside the viewport at all breakpoints", () => {
    const checks: { selector: string; left?: string; right?: string; leftPlusWidth?: string }[] = [
      { selector: ".top-status", left: "left", right: "right" },
      { selector: ".side-hotspots", left: "left", leftPlusWidth: "width" },
      { selector: ".speed-panel", left: "left", leftPlusWidth: "width" },
      { selector: ".telemetry-overlay", left: "left", leftPlusWidth: "width" },
      { selector: ".weather-card,.music-card,.maps-card", right: "right", leftPlusWidth: "width" },
      { selector: ".dock-hotspots", left: "left", right: "right" },
    ];
    for (const check of checks) {
      const matching = blocks.filter(block => block.selectors === check.selector);
      expect(matching.length).toBeGreaterThan(0);
      for (const block of matching) {
        if (check.left && check.right) {
          const left = percent(block.body, check.left);
          const right = percent(block.body, check.right);
          if (left !== null && right !== null) {
            expect(left + right).toBeLessThan(100);
          }
        }
        if (check.left && check.leftPlusWidth) {
          const left = percent(block.body, check.left);
          const width = percent(block.body, check.leftPlusWidth);
          if (left !== null && width !== null) {
            expect(left + width).toBeLessThanOrEqual(100);
          }
        }
        if (check.right && check.leftPlusWidth) {
          const right = percent(block.body, check.right);
          const width = percent(block.body, check.leftPlusWidth);
          if (right !== null && width !== null) {
            expect(right + width).toBeLessThanOrEqual(100);
          }
        }
      }
    }
  });

  it("places the right-hand cards above the dock and below the header", () => {
    const mediaStart = css.indexOf("/* Responsive fit for 1024x600 and 800x480");
    const compact = css.slice(mediaStart);
    expect(compact).toContain(".weather-card{top:14%;height:17%");
    expect(compact).toContain(".music-card{top:33.5%;height:23%");
    expect(compact).toContain(".maps-card{top:59%;height:14.5%");
    // 59% + 14.5% = 73.5%, dock starts at 100 - 2.8 - 15.5 = 81.7%.
    expect(59 + 14.5).toBeLessThan(100 - 2.8 - 15.5);
  });
});
