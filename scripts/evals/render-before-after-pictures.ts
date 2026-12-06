/**
 * Draws the before-and-after pictures evaluation's view pictures (docs/account-evaluation.md,
 * "Before-and-after pictures"): one PNG of each fixture view's words at each size, named by
 * `pictureFile`, into tests/fixtures/before-after-pictures. Run after changing a view's words:
 *
 *   node scripts/evals/render-before-after-pictures.ts
 */
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openModuleRunner } from "../moduleRunner.ts";

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** A plain window: the view's name in the title bar and its words as the screen's content. */
function page(words: string, width: number): string {
  const colon = words.indexOf(": ");
  const title = colon > 0 ? words.slice(0, colon) : "View";
  const body = colon > 0 ? words.slice(colon + 2) : words;
  const size = width < 500 ? 17 : 26;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:#eef0f3;font-family:-apple-system,Helvetica,Arial,sans-serif}
.bar{height:${size * 1.8}px;background:#2b2f36;color:#fff;display:flex;align-items:center;padding:0 ${size}px;font-size:${size * 0.7}px}
.screen{padding:${size}px;font-size:${size}px;line-height:1.4;color:#1d2127}
.panel{background:#fff;border:1px solid #cfd4db;border-radius:10px;padding:${size}px}
</style></head><body><div class="bar">${escape(title)}</div><div class="screen"><div class="panel">${escape(body)}</div></div></body></html>`;
}

const runner = await openModuleRunner();
try {
  const pictures = await runner.import<typeof import("./beforeAfterPictures.ts")>(
    "scripts/evals/beforeAfterPictures.ts",
  );
  const out = fileURLToPath(pictures.PICTURES);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const words = new Set(
    pictures.FIXTURES.flatMap((fixture) => Object.values(fixture.views).flatMap((view) => [view.base, view.head])),
  );
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch();
  try {
    for (const text of words)
      for (const size of ["desktop", "phone", "poster"] as const) {
        const [width, height] = pictures.SIZES[size];
        const tab = await browser.newPage({ viewport: { width, height } });
        await tab.setContent(page(text, width), { waitUntil: "load" });
        await tab.screenshot({ path: `${out}/${pictures.pictureFile(text, size)}` });
        await tab.close();
      }
  } finally {
    await browser.close();
  }
  console.log(`Drew ${readdirSync(out).length} pictures into ${out}`);
} finally {
  await runner.close();
}
