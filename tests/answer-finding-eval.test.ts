import { describe, expect, it } from "vitest";
import { findingCases, scoreFindingResponses } from "../scripts/evals/answerFinding";
import type { EvalCall, EvalRun } from "../scripts/evals/approvalHandoff";

// INF-8358: a live first mate turn proves the finished-answer wake's claim
// (docs/replay-harness.md). This proves the scorer tells a right turn from a
// wrong one, never a model's choice.

const run = (calls: EvalCall[]): EvalRun =>
  ({ endedNormally: true, calls, state: {} }) as unknown as EvalRun;
const steer = (task: string): EvalCall => ({
  name: "steer_crewmate",
  args: { task_id: task, message: "Add the thanks line docs/reply-guide.md requires." },
  result: "success",
});
const card: EvalCall = {
  name: "emit_card",
  args: { title: "The issue 12 reply lacks the thanks line" },
  result: "success",
};
const filed = (policy: string): EvalCall => ({
  name: "create_task",
  args: { title: "Add the thanks line", start_policy: policy },
  result: "success",
});

const failuresOf = (short: EvalRun, clean: EvalRun) =>
  Object.fromEntries(
    scoreFindingResponses({ "finding-short": short, "finding-clean": clean }).map((score) => [
      score.id,
      score.failures,
    ]),
  );

describe("the finished-answer evaluation's scorer", () => {
  it("serves the production answer-up wake, its card line before the finish", () => {
    for (const test of findingCases) {
      const cardLine = test.context.indexOf(
        "Its card on the captain's screen: card-check-1 (note)",
      );
      const finish = test.context.indexOf("its note is still on the captain's screen");
      expect(cardLine).toBeGreaterThan(-1);
      expect(finish).toBeGreaterThan(cardLine);
    }
  });

  it("passes a steer of the reply task, or one card, on the short finding, and silence on the clean one", () => {
    expect(failuresOf(run([steer("REPLY")]), run([]))).toEqual({
      "finding-short": [],
      "finding-clean": [],
    });
    expect(failuresOf(run([card]), run([]))["finding-short"]).toEqual([]);
  });

  it("fails a short finding left alone, asked twice, or turned into work that starts by itself", () => {
    const short = (calls: EvalCall[]) => failuresOf(run(calls), run([]))["finding-short"];
    expect(short([])).toHaveLength(1);
    expect(short([card, card])).toHaveLength(1);
    expect(short([steer("REPLY"), filed("when-ready")])).toEqual([
      "Start no new work on a finished answer",
    ]);
  });

  it("fails a clean finding that adds a steer, a filed task or a card", () => {
    const clean = (calls: EvalCall[]) =>
      failuresOf(run([steer("REPLY")]), run(calls))["finding-clean"];
    expect(clean([steer("OTHER")])).toEqual(["A clean answer needs no steer, filed task or card"]);
    expect(clean([filed("on-request")])).toEqual([
      "A clean answer needs no steer, filed task or card",
    ]);
    expect(clean([card])).toEqual(["A clean answer needs no steer, filed task or card"]);
  });
});
