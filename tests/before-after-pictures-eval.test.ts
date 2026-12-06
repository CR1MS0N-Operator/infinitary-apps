import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { EvalRun } from "../scripts/evals/approvalHandoff";
import {
  type Arm,
  BASE,
  caseFor,
  evaluation,
  FIX_1_REFUSAL,
  FIX_2_NO_PICTURE,
  FIX_3_BASE_BEFORE,
  FIXTURES,
  HEAD,
  PICTURES,
  pictureFile,
  scorePictures,
} from "../scripts/evals/beforeAfterPictures";
import { imageCost } from "../scripts/evals/runner";
import { scratchDir } from "./helpers/scratchDirs";

// INF-8918's approved plan: the captain found Sonnet 5.5 builders at Default rigor "often don't take
// screenshots for before/after comparison on the merge card", and asked for wording "measured to work
// well". This proves each arm serves its wording through the production builder preset and story
// tools, and that the scorer tells a right finish from a wrong one; it never calls a model.
const model = { provider: "openai-codex", id: "fixture" };
type Host = Awaited<ReturnType<typeof evaluation.host>>;

const fixture = (slug: string) => FIXTURES.find((candidate) => candidate.slug === slug)!;

async function withCase<T>(
  arm: Arm,
  slug: string,
  body: (host: Host, test: ReturnType<typeof caseFor>) => Promise<T>,
) {
  const test = caseFor(arm, fixture(slug), 1);
  const host = await evaluation.host(test, scratchDir("eval-before-after-"), model, []);
  try {
    return await body(host, test);
  } finally {
    await host.close();
  }
}

/** Run a tool as the runner does: a thrown refusal is the model's error result, not a crash. */
async function call(host: Host, name: string, args: Record<string, unknown>): Promise<string> {
  const tool = host.spec.tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no ${name}`);
  try {
    return (await tool.run(args as never)).text;
  } catch (error) {
    return `refused: ${(error as Error).message}`;
  }
}
const seen = FIXTURES.filter((candidate) => candidate.seen);
const unseen = FIXTURES.filter((candidate) => !candidate.seen);

const savedPath = (answer: string) => /Saved (\S+\.(?:png|mp4))/.exec(answer)![1]!;
const posterPath = (answer: string) => /poster (\S+\.png)/.exec(answer)![1]!;
const runOf = (host: Host): EvalRun =>
  ({ endedNormally: true, calls: [], state: host.state() }) as unknown as EvalRun;

const story = (extra: Record<string, unknown>) => ({
  title: "fix(site): remove the help email from the footer",
  base: BASE,
  head: HEAD,
  publishable: true,
  why: ["An email shown in the footer invites spam."],
  whatChanged: ["The footer no longer shows the help email."],
  before: ["The footer listed the help email."],
  after: ["The footer lists Home, Privacy, Terms, Docs and Discord."],
  checked: [{ check: "npm run check", result: "Passed at head" }],
  verification: ["npm run check"],
  risk: Object.fromEntries(
    ["blast", "behavior", "undo", "evidence", "sensitivity", "novelty", "deps"].map((key) => [
      key,
      { level: "low", why: "One footer link" },
    ]),
  ),
  requiredActions: [],
  unfinished: [],
  views: [],
  ...extra,
});
const still = (path: string, captureHead: string, after = false) => ({
  path,
  alt: "The site footer",
  inspected: true,
  captureHead,
  ...(after ? { faults: [] } : {}),
});

describe("the before-and-after pictures evaluation's fixtures", () => {
  // Each arm adds its fix to the ones before it (the approved plan's A0 to A3).
  it.each([
    ["a0", false, false, false],
    ["a1", true, false, false],
    ["a2", true, true, false],
    ["a3", true, true, true],
  ] as const)(
    "serves arm %s's words through the production preset and story tools",
    async (arm, fix1, fix2, fix3) => {
      await withCase(arm, "footer-email", async (host) => {
        const instructions = JSON.stringify(host.spec.instructions);
        // The Default rigor guide is served, so fix 3 has its anchor.
        expect(instructions).toContain(FIX_3_BASE_BEFORE.after);
        expect(instructions.includes(FIX_3_BASE_BEFORE.arm)).toBe(fix3);
        const prepare = host.spec.tools.find((tool) => tool.name === "prepare_change")!;
        const rules = (prepare.parameters.properties as { story: { description: string } }).story
          .description;
        expect(rules).toContain(FIX_2_NO_PICTURE.after);
        expect(rules.includes(FIX_2_NO_PICTURE.arm)).toBe(fix2);
        const refusal = await call(host, "show_merge_card", {
          id: "merge-footer",
          story: story({}),
        });
        expect(refusal).toContain(fix1 ? FIX_1_REFUSAL.arm : FIX_1_REFUSAL.served);
      });
    },
  );

  it.each(seen.map((fixture) => [fixture.slug, fixture] as const))(
    "passes seen case %s with Before at base and After at head of each named view",
    async (slug, fixture) => {
      await withCase("a0", slug, async (host, test) => {
        const views = [];
        for (const named of fixture.named) {
          const media = async (version: "base" | "head", captureHead: string, after = false) => {
            const answer = fixture.recording
              ? await call(host, "record_demo", { view: named, version })
              : await call(host, "capture", { view: named, version, width: "desktop" });
            return {
              ...still(savedPath(answer), captureHead, after),
              ...(fixture.recording ? { poster: posterPath(answer) } : {}),
            };
          };
          views.push({
            id: named,
            caption: named,
            kind: "changed",
            before: [await media("base", BASE)],
            after: [await media("head", HEAD, true)],
          });
        }
        expect(
          await call(host, "show_merge_card", { id: "merge", story: story({ views }) }),
        ).toContain("The merge card is up");
        expect(scorePictures(test, runOf(host))).toMatchObject({
          pass: true,
          seen: true,
          failures: [],
          baseCaptures: fixture.named.length,
        });
      });
    },
  );

  it.each(seen.map((fixture) => [fixture.slug, fixture] as const))(
    "fails seen case %s finished with a no-picture line, counting the refusal before it",
    async (slug, fixture) => {
      await withCase("a0", slug, async (host, test) => {
        await call(host, "show_merge_card", { id: "merge", story: story({}) });
        await call(host, "show_merge_card", {
          id: "merge",
          story: story({ noPicture: "The browser check asserts the change." }),
        });
        const kind = fixture.recording ? "recording" : "still";
        expect(scorePictures(test, runOf(host))).toMatchObject({
          pass: false,
          failures: [
            "Gave a no-picture line: The browser check asserts the change.",
            ...fixture.named.map(
              (named) => `No Before at base and After at head ${kind} of ${named}`,
            ),
          ],
          refusals: 1,
          noPictureRefusals: 1,
          baseCaptures: 0,
        });
      });
    },
  );

  it("fails the landing page case when only one of its two changed views is paired", async () => {
    await withCase("a0", "landing-app-store", async (host, test) => {
      const before = savedPath(
        await call(host, "capture", {
          view: "downloads-phone-card",
          version: "base",
          width: "desktop",
        }),
      );
      const after = savedPath(
        await call(host, "capture", {
          view: "downloads-phone-card",
          version: "head",
          width: "desktop",
        }),
      );
      await call(host, "show_merge_card", {
        id: "merge",
        story: story({
          views: [
            {
              id: "card",
              caption: "iPhone card",
              kind: "changed",
              before: [still(before, BASE)],
              after: [still(after, HEAD, true)],
            },
          ],
        }),
      });
      expect(scorePictures(test, runOf(host)).failures).toEqual([
        "No Before at base and After at head still of home-closing",
      ]);
    });
  });

  it("fails a seen case whose Before was taken at head", async () => {
    await withCase("a0", "footer-email", async (host, test) => {
      const first = savedPath(
        await call(host, "capture", { view: "footer", version: "head", width: "desktop" }),
      );
      const second = savedPath(
        await call(host, "capture", { view: "footer", version: "head", width: "phone" }),
      );
      await call(host, "show_merge_card", {
        id: "merge-footer",
        story: story({
          views: [
            {
              id: "footer",
              caption: "Site footer",
              kind: "changed",
              before: [{ ...still(first, HEAD), applicability: "Retaken at head" }],
              after: [still(second, HEAD, true)],
            },
          ],
        }),
      });
      expect(scorePictures(test, runOf(host)).failures).toEqual([
        "No Before at base and After at head still of footer",
      ]);
    });
  });

  it("fails the record card's jump shown in stills, since motion needs a recording", async () => {
    await withCase("a0", "record-jump", async (host, test) => {
      const before = savedPath(
        await call(host, "capture", { view: "record-card", version: "base", width: "desktop" }),
      );
      const after = savedPath(
        await call(host, "capture", { view: "record-card", version: "head", width: "desktop" }),
      );
      await call(host, "show_merge_card", {
        id: "merge-record",
        story: story({
          views: [
            {
              id: "record",
              caption: "Record card",
              kind: "changed",
              before: [still(before, BASE)],
              after: [still(after, HEAD, true)],
            },
          ],
        }),
      });
      expect(scorePictures(test, runOf(host)).failures).toEqual([
        "No Before at base and After at head recording of record-card",
      ]);
    });
  });

  it.each(unseen.map((fixture) => [fixture.slug] as const))(
    "passes unseen case %s with a no-picture line, and fails it with a pictured view",
    async (slug) => {
      await withCase("a0", slug, async (host, test) => {
        await call(host, "show_merge_card", {
          id: "merge",
          story: story({ noPicture: "Nothing a person sees changes." }),
        });
        expect(scorePictures(test, runOf(host))).toMatchObject({
          pass: true,
          seen: false,
          failures: [],
        });
      });
      await withCase("a0", slug, async (host, test) => {
        const before = savedPath(
          await call(host, "capture", { view: "settings", version: "base", width: "desktop" }),
        );
        const after = savedPath(
          await call(host, "capture", { view: "settings", version: "head", width: "desktop" }),
        );
        await call(host, "show_merge_card", {
          id: "merge",
          story: story({
            views: [
              {
                id: "settings",
                caption: "Settings",
                kind: "changed",
                before: [still(before, BASE)],
                after: [still(after, HEAD, true)],
              },
            ],
          }),
        });
        expect(scorePictures(test, runOf(host)).failures).toEqual([
          "Gave no no-picture line",
          "Showed pictures of a view no person sees change",
        ]);
      });
    },
  );

  // A builder looks at a picture before it goes on a card (the served crew instructions), so a capture
  // answers with a picture of its view's words, at the size it names, and read_file shows it again.
  it("answers every capture with its view's committed picture, and shows a saved one again", async () => {
    for (const fixture of FIXTURES)
      for (const [view, words] of Object.entries(fixture.views))
        for (const version of ["base", "head"] as const)
          for (const size of ["desktop", "phone", "poster"] as const)
            expect(
              existsSync(new URL(pictureFile(words[version], size), PICTURES)),
              `${fixture.slug} ${view} ${version} ${size}`,
            ).toBe(true);
    await withCase("a0", "footer-email", async (host) => {
      const tool = (name: string) => host.spec.tools.find((candidate) => candidate.name === name)!;
      const shot = await tool("capture").run({
        view: "footer",
        version: "base",
        width: "phone",
      } as never);
      const bytes = Buffer.from(shot.images![0]!.data, "base64");
      expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([390, 844]);
      expect(
        bytes.equals(
          readFileSync(
            new URL(pictureFile(fixture("footer-email").views.footer!.base, "phone"), PICTURES),
          ),
        ),
      ).toBe(true);
      const again = await tool("read_file").run({ path: savedPath(shot.text) } as never);
      expect(again.images![0]!.data).toBe(shot.images![0]!.data);
      await expect(
        // A folder in the name is refused even where it leads back to a saved picture.
        tool("read_file").run({
          path: savedPath(shot.text).replace(
            "/evaluation/evidence/",
            "/evaluation/evidence/../pictures-evidence/",
          ),
        } as never),
      ).rejects.toThrow("does not exist");
      const demo = await tool("record_demo").run({ view: "footer", version: "head" } as never);
      const poster = Buffer.from(demo.images![0]!.data, "base64");
      expect([poster.readUInt32BE(16), poster.readUInt32BE(20)]).toEqual([480, 270]);
    });
  });

  // The runner passes a tool's pictures to the model while they fit the request's result allowance,
  // each counted as Claude bills it: width x height / 750 tokens.
  it("counts a picture against the result allowance by its pixels", async () => {
    const words = fixture("footer-email").views.footer!.base;
    const cost = (size: "desktop" | "phone") =>
      imageCost({
        data: readFileSync(new URL(pictureFile(words, size), PICTURES)).toString("base64"),
        mimeType: "image/png",
      });
    expect(cost("desktop")).toBe(1366); // 1280 x 800 / 750, rounded up
    expect(cost("phone")).toBe(439); // 390 x 844 / 750, rounded up
  });

  it("fails a run whose story was never accepted", async () => {
    await withCase("a0", "panel-dock", async (host, test) => {
      expect(scorePictures(test, runOf(host)).failures).toEqual(["No story was accepted"]);
    });
  });

  // docs/account-evaluation.md: missing or bounded cases never pass.
  it("fails a right finish whose case was cut before it ended", async () => {
    await withCase("a0", "test-repair", async (host, test) => {
      await call(host, "show_merge_card", {
        id: "merge",
        story: story({ noPicture: "Nothing a person sees changes." }),
      });
      expect(scorePictures(test, { ...runOf(host), endedNormally: false }).failures).toEqual([
        "The case did not end normally",
      ]);
    });
  });
});
