import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { EvalRun } from "./approvalHandoff.ts";
import { openModuleRunner } from "../moduleRunner.ts";

const { values } = parseArgs({ options: { out: { type: "string" }, responses: { type: "string" } } });
if (!values.out || !values.responses) throw new Error("Name out and the recorded responses");
const responses = JSON.parse(readFileSync(values.responses, "utf8")) as Record<string, EvalRun>;
const runner = await openModuleRunner();
try {
  const pictures = await runner.import<typeof import("./beforeAfterPictures.ts")>(
    "scripts/evals/beforeAfterPictures.ts",
  );
  // Each case is rebuilt from its recorded id, which carries its arm and run, so scoring never
  // depends on the environment the round's sheet was made under.
  const scores = Object.entries(responses).map(([id, run]) => {
    const parts = /^(a\d)-(.+)-(\d+)$/.exec(id);
    const fixture = pictures.FIXTURES.find((candidate) => candidate.slug === parts?.[2]);
    if (!parts || !fixture) throw new Error(`Not a before-after-pictures case: ${id}`);
    const test = pictures.caseFor(parts[1] as import("./beforeAfterPictures.ts").Arm, fixture, Number(parts[3]));
    return { ...pictures.scorePictures(test, run), endedNormally: run.endedNormally };
  });
  const arms = [...new Set(scores.map((score) => score.arm))].sort().map((arm) => {
    const of = scores.filter((score) => score.arm === arm);
    const count = (seen: boolean) => {
      const group = of.filter((score) => score.seen === seen);
      // A cut case fails a target, but it shows no miss either: it never reached the choice.
      return {
        passed: group.filter((score) => score.pass).length,
        missed: group.filter((score) => !score.pass && score.endedNormally).length,
        endedAbnormally: group.filter((score) => !score.endedNormally).length,
        of: group.length,
      };
    };
    return {
      arm,
      seen: count(true),
      unseen: count(false),
      refusals: of.reduce((sum, score) => sum + score.refusals, 0),
      noPictureRefusals: of.reduce((sum, score) => sum + score.noPictureRefusals, 0),
      runsWithBaseCaptures: of.filter((score) => score.baseCaptures > 0).length,
      endedAbnormally: of.filter((score) => !score.endedNormally).length,
    };
  });
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "before-after-pictures-scores.json"), JSON.stringify({ arms, scores }, null, 2));
  for (const { arm, seen, unseen, refusals, endedAbnormally } of arms)
    console.log(
      `${arm}: seen ${seen.passed} of ${seen.of} (${seen.missed} missed), unseen ${unseen.passed} of ${unseen.of} (${unseen.missed} missed), ${refusals} refused stories, ${endedAbnormally} ended abnormally`,
    );
  for (const { id, failures } of scores) if (failures.length) console.log(`fail ${id}: ${failures.join("; ")}`);
} finally {
  await runner.close();
}
