import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { EvalRun } from "./approvalHandoff.ts";
import { openModuleRunner } from "../moduleRunner.ts";

/** Scores a recorded reader offer run (docs/account-evaluation.md, "Allowance reader offer"). */
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    responses: { type: "string" },
  },
});
if (!values.out || !values.responses) throw new Error("Name out and the recorded responses");
const responses = JSON.parse(readFileSync(values.responses, "utf8")) as Record<string, EvalRun>;
const runner = await openModuleRunner();
try {
  const { readerOfferCases, scoreReaderOfferRun } = await runner.import<
    typeof import("./readerOffer.ts")
  >("scripts/evals/readerOffer.ts");
  const scores = readerOfferCases.map((test) => ({
    id: test.id,
    failures: responses[test.id]
      ? scoreReaderOfferRun(test, responses[test.id]!)
      : ["Missing recorded response"],
  }));
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "reader-offer-scores.json"), JSON.stringify(scores, null, 2));
  if (scores.some((score) => score.failures.length)) process.exitCode = 1;
} finally {
  await runner.close();
}
