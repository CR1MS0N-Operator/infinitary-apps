import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { LedgerEntry } from "./release-announce.ts";
import { xTextWeight } from "./x-release-text/index.ts";

export type StableChanges = { previous: string; total: number };
export type XPicture = { name: string; alt: string; mime: "image/png" | "image/webp"; bytes: Buffer };
export type XDraft = { text: string; weight: number; pictures: XPicture[] };

/** The equivalent of one release-note change file per merged change, exclusions included. */
export function stableChanges(root: string, version: string): StableChanges {
  const tag = `v${version}`;
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  const stable = git("tag", "--merged", tag, "--sort=-version:refname")
    .split("\n")
    .filter((name) => /^v\d+\.\d+\.\d+$/.test(name));
  const at = stable.indexOf(tag);
  const previous = at < 0 ? undefined : stable[at + 1];
  if (!previous) throw new Error(`No earlier stable tag is available for ${tag}.`);
  const added = git("diff", "--no-renames", "--diff-filter=A", "--name-only", previous, tag, "--", "release-notes/changes/*.json");
  return { previous: previous.slice(1), total: added ? added.split("\n").length : 0 };
}

export function fitXText(version: string, { previous, total }: StableChanges, titles: readonly string[], link: string) {
  const headline = `Infinitary ${version} is out: ${total} changes shipped since ${previous}.`;
  const short = `Infinitary ${version}: ${total} changes since ${previous}.`;
  const lines = titles.map((title) => `– ${title.replace(/\s+/g, " ").trim()}`);
  const attempt = (head: string, count: number, lead: string) => {
    const text = [head, lines.slice(0, count).join("\n"), lead + link].filter(Boolean).join("\n\n");
    return { text, weight: xTextWeight(text) };
  };
  for (const draft of [attempt(headline, lines.length, "Full release notes: "), attempt(headline, lines.length, "")]) {
    if (draft.weight <= 280) return draft;
  }
  for (let count = lines.length; count >= 0; count--) {
    const draft = attempt(short, count, "");
    if (draft.weight <= 280) return draft;
  }
  throw new Error("The X headline and What's new link do not fit in 280.");
}

/** The calendar day an instant falls on in Pacific time, where the project's release dates are told, as UTC midnight of that date. */
function pacificDay(at: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "numeric", day: "numeric" })
    .formatToParts(new Date(at));
  const part = (type: string) => Number(parts.find((each) => each.type === type)?.value);
  return Date.UTC(part("year"), part("month") - 1, part("day"));
}

/**
 * The release card's last line, "N days since <previous stable>", from the two release records' publication dates.
 * It counts calendar days, not 24-hour spans, so a stable out on December 3 and the next on December 5 is 2 days apart.
 */
export function sinceLine(previous: string, previousAt: string, publishedAt: string): string {
  const days = (pacificDay(publishedAt) - pacificDay(previousAt)) / 86_400_000;
  if (!Number.isInteger(days) || days < 0)
    throw new Error(`Cannot count days from ${previous}'s publication at ${previousAt} to this stable's at ${publishedAt}.`);
  return `${days} ${days === 1 ? "day" : "days"} since ${previous}`;
}

function releaseCard(root: string, version: string, total: number, since: string, chrome: string): XPicture {
  const scratch = mkdtempSync(join(tmpdir(), "x-release-card-"));
  try {
    const fonts = join(root, ".claude/skills/infinitary-design/assets/fonts");
    const font = (name: string) => `data:font/woff2;base64,${readFileSync(join(fonts, name)).toString("base64")}`;
    const html = join(scratch, "card.html");
    writeFileSync(html, `<!doctype html><html lang="en"><meta charset="utf-8"><title>Infinitary ${version}</title>
<style>
@font-face{font-family:Grotesk;src:url(${font("spacegrotesk-latin.woff2")});font-weight:300 700}
@font-face{font-family:Mono;src:url(${font("jetbrainsmono-normal-latin.woff2")});font-weight:100 800}
*{box-sizing:border-box} html,body{width:1600px;height:900px;margin:0;overflow:hidden}
body{background:radial-gradient(ellipse 46% 60% at 50% 48%,#7fdcff21,transparent 70%),#05070d;color:#e9eef8;font-family:Grotesk,sans-serif;text-align:center}
main{width:800px;height:900px;margin:auto;display:flex;flex-direction:column;align-items:center;justify-content:center}
h1{display:flex;align-items:baseline;gap:22px;font-size:74px;font-weight:500;line-height:1.2;letter-spacing:-.02em;margin:0}
h1 span{font:400 58px Mono,monospace;color:#98a4bd;letter-spacing:0}
strong{font-size:${Math.min(352, 1150 / String(total).length)}px;font-weight:300;line-height:.92;letter-spacing:-.04em;color:#7fdcff;margin-top:10px}
p{font-size:80px;line-height:1.2;margin:0}
footer{font:400 37px/1.3 Mono,monospace;color:#7a86a0;letter-spacing:.02em;margin-top:22px}
</style><main><h1>Infinitary <span>${version}</span></h1><strong>${total}</strong><p>changes shipped</p>
<footer>${since}</footer></main></html>`);
    const output = join(scratch, "release-card.png");
    const env = { PATH: process.env.PATH, HOME: scratch, LANG: "en_US.UTF-8", TMPDIR: scratch };
    execFileSync(chrome, ["--headless", "--disable-background-networking", "--no-first-run", "--no-default-browser-check",
      `--user-data-dir=${join(scratch, "profile")}`, "--force-device-scale-factor=1", "--window-size=1600,900",
      "--timeout=10000", `--screenshot=${output}`, pathToFileURL(html).href], { timeout: 30_000, env, stdio: "ignore" });
    const bytes = readFileSync(output);
    if (bytes.readUInt32BE(16) !== 1600 || bytes.readUInt32BE(20) !== 900 || bytes.length > 5_000_000)
      throw new Error("Chrome did not draw a 1600 × 900 release card within X's image limit.");
    return { name: "release-card.png", mime: "image/png", bytes, alt: `Infinitary ${version}: ${total} changes shipped, ${since}` };
  } finally {
    rmSync(scratch, { force: true, recursive: true });
  }
}

export async function buildXDraft(
  root: string, version: string, publishedAt: string, releasedAt: (stable: string) => Promise<string>,
  highlights: readonly LedgerEntry[], link: string, chrome: string,
): Promise<XDraft> {
  const changes = stableChanges(root, version);
  const since = sinceLine(changes.previous, await releasedAt(changes.previous), publishedAt);
  const picks = highlights.slice(0, 3);
  const draft = fitXText(version, changes, picks.map((pick) => pick.title), link);
  const pictures = [releaseCard(root, version, changes.total, since, chrome)];
  for (const { picture } of picks) {
    if (!picture?.dark) continue;
    if (!/^[a-z\d][a-z\d-]*\.webp$/i.test(picture.dark) || !picture.alt?.trim())
      throw new Error("A dark hero is missing its WebP file name or alt text.");
    const bytes = execFileSync("git", ["-C", root, "show", `v${version}:release-notes/pictures/${picture.dark}`]);
    if (bytes.length > 5_000_000) throw new Error(`The dark hero ${picture.dark} exceeds X's 5 MB limit.`);
    pictures.push({ name: picture.dark, alt: picture.alt, mime: "image/webp", bytes });
  }
  return { ...draft, pictures };
}

export function writeXPreview(dir: string, draft: XDraft): void {
  const root = resolve(dir);
  mkdirSync(root, { recursive: true });
  for (const { name, bytes } of draft.pictures) writeFileSync(join(root, name), bytes);
  const pictures = draft.pictures.map(({ name, alt, mime }) => ({ name, alt, mime }));
  writeFileSync(join(root, "post.json"), `${JSON.stringify({ text: draft.text, weight: draft.weight, pictures }, null, 2)}\n`);
}
