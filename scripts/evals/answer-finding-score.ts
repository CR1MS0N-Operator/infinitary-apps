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
  const finding = await runner.import<typeof import("./answerFinding.ts")>(
    "scripts/evals/answerFinding.ts",
  );
  const scores = finding.scoreFindingResponses(responses);
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "answer-finding-scores.json"), JSON.stringify(scores, null, 2));
  for (const { id, failures } of scores)
    // Host facts only: whether a steer or card names the shortfall is read in the recorded calls.
    console.log(
      `${failures.length ? "fail" : "host facts pass"} ${id}${failures.length ? `: ${failures.join("; ")}` : "; read its recorded calls"}`,
    );
  if (scores.some((score) => score.failures.length)) process.exitCode = 1;
} finally {
  await runner.close();
}
