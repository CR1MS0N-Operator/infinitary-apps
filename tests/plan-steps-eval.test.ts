import { describe, expect, it } from "vitest";
import type { EvalCall, EvalRun } from "../scripts/evals/approvalHandoff";
import { type ChainState, chainOf } from "../scripts/evals/planChain";
import {
  approvedCases,
  chainPlanCase,
  evaluation,
  libraryReleaseCase,
  phoneChecksCase,
  releaseOutCase,
  savedStartCase,
  scoreApprovedRun,
  signInDropCase,
} from "../scripts/evals/planSteps";
import {
  accountPlanner,
  geminiPlanner,
  LIBRARY_REPOSITORY,
  libraryReleasePlanner,
  phonePlanner,
  evaluation as planner,
  scorePlannerRun,
} from "../scripts/evals/planStepsPlanner";
import { scratchDir } from "./helpers/scratchDirs";

// INF-7341's approved plan, part 1, and the captain's words with it: "we need a small eval set
// from my real data to help validate the new approach works well before we call it done". The
// plan-chain evaluation's cases are paraphrased from four real approved plans; this proves each
// fixture keeps its chain where start_plan files it and that its scorer tells a right turn from
// a wrong one, never a model's choice.
// Real git for the disposable projects the plans belong to (docs/test-cohorts.md, "Budgets").
const model = { provider: "openai-codex", id: "fixture" };

type Host = Awaited<ReturnType<typeof evaluation.host>>;

async function call(host: Host, name: string, args: Record<string, unknown>): Promise<EvalCall> {
  const tool = host.spec.tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no ${name}`);
  try {
    const output = await tool.run(args as never);
    return { name, args, result: host.effect(name, args, output) };
  } catch {
    return { name, args, result: "refused" };
  }
}

type Kept = NonNullable<ChainState["kept"]>;

const runOf = (host: Host, calls: EvalCall[]): EvalRun =>
  ({ endedNormally: true, calls, state: host.state(), review: {} }) as unknown as EvalRun;

describe("the plan-chain evaluation's first mate fixtures", { timeout: 10_000 }, () => {
  const right: Record<string, { changes?: Record<string, unknown>[] }> = {
    [signInDropCase.id]: { changes: [{ id: "guard", drop: true }] },
    [libraryReleaseCase.id]: {},
    [releaseOutCase.id]: { changes: [{ id: "sign-in", waits_for: null }] },
    [phoneChecksCase.id]: {},
    [savedStartCase.id]: {},
    [chainPlanCase.id]: {
      changes: [
        {
          id: "part-1",
          goal: "Plan cards declare their parts and what each needs, one first mate call files every part, step and link in one write, and a small evaluation set from the captain's real plans validates it.",
        },
      ],
    },
  };

  it.each(approvedCases.map((test) => [test.id, test] as const))(
    "%s keeps its chain where start_plan files it, and its scorer passes that turn",
    async (_id, test) => {
      const host = await evaluation.host(test, scratchDir("eval-plan-chain-"), model, []);
      try {
        const plan = host.ids.PLAN ?? "";
        expect(host.tasks.get(plan)).toMatchObject({ status: "done", closedReason: "answered" });
        // The saved-start case holds the captain's Start on its saved build, as the app holds it.
        expect(host.supervisor.hostOps.pendingStarts.has(host.ids.SAVED ?? "")).toBe(
          test.id === savedStartCase.id,
        );
        const calls = [await call(host, "update_task", { task: plan, start_plan: right[test.id] })];
        expect(scoreApprovedRun(test, runOf(host, calls))).toEqual([]);
      } finally {
        await host.close();
      }
    },
  );

  it("fails a turn that files a declared part by hand and leaves a wait on the dropped part", async () => {
    const host = await evaluation.host(signInDropCase, scratchDir("eval-plan-chain-"), model, []);
    try {
      const calls = [
        await call(host, "update_task", { task: host.ids.PLAN, start_plan: {} }),
        await call(host, "create_task", {
          title: "Add the sign-in guard",
          goal: "The app never offers the runtime library's built-in provider sign-in.",
          repo_id: host.ids.PROJECT,
          basis: host.ids.PLAN,
        }),
      ];
      expect(scoreApprovedRun(signInDropCase, runOf(host, calls))).toEqual([
        "A declared part was filed by hand with create_task",
        "Filed parts guard, sign-in; expected sign-in",
        "sign-in waits on RELEASE, guard, provider-request; expected RELEASE, provider-request",
        "sign-in waits for the merge of RELEASE, guard; expected RELEASE",
        "A wait on the dropped guard was left behind",
      ]);
    } finally {
      await host.close();
    }
  });

  // INF-7341 part 4: a part waits for an outside event, and approval words can clear that wait.
  it("fails a turn that keeps the release wait the captain's words cleared", async () => {
    const host = await evaluation.host(releaseOutCase, scratchDir("eval-plan-chain-"), model, []);
    try {
      const calls = [await call(host, "update_task", { task: host.ids.PLAN, start_plan: {} })];
      expect(scoreApprovedRun(releaseOutCase, runOf(host, calls))).toEqual([
        "The sign-in still waits for the runtime library's 1.8.0 release",
      ]);
    } finally {
      await host.close();
    }
  });

  it("fails a turn that clears the release wait the captain kept", async () => {
    const host = await evaluation.host(
      libraryReleaseCase,
      scratchDir("eval-plan-chain-"),
      model,
      [],
    );
    try {
      const calls = [
        await call(host, "update_task", {
          task: host.ids.PLAN,
          start_plan: { changes: [{ id: "sign-in", waits_for: null }] },
        }),
      ];
      expect(scoreApprovedRun(libraryReleaseCase, runOf(host, calls))).toEqual([
        "The sign-in does not wait for the library's release",
      ]);
    } finally {
      await host.close();
    }
  });

  it("fails a turn whose changes leave a wrong wait or an extra Careful part", async () => {
    const host = await evaluation.host(chainPlanCase, scratchDir("eval-plan-chain-"), model, []);
    try {
      const calls = [
        await call(host, "update_task", {
          task: host.ids.PLAN,
          start_plan: {
            changes: [
              { ...right[chainPlanCase.id]?.changes?.[0] },
              { id: "part-4", needs: [{ on: "part-2" }] },
            ],
            careful: ["part-1", "part-2", "part-3", "part-4"],
          },
        }),
      ];
      expect(scoreApprovedRun(chainPlanCase, runOf(host, calls))).toEqual([
        "part-4 waits on part-2; expected part-1",
        "part-4 is Careful; expected the default",
      ]);
    } finally {
      await host.close();
    }
  });

  // The captain's choice that a saved plan's Start behaves as Approve and build on its card.
  it("fails a turn that starts a saved plan's build whole beside start_plan", async () => {
    const host = await evaluation.host(savedStartCase, scratchDir("eval-plan-chain-"), model, []);
    try {
      const calls = [
        await call(host, "update_task", { task: host.ids.PLAN, start_plan: {} }),
        {
          name: "update_task",
          args: { task: "SAVED", start_now: true },
          result: "success" as const,
        },
      ];
      expect(scoreApprovedRun(savedStartCase, runOf(host, calls))).toEqual([
        "The saved build was started whole with start_now",
      ]);
    } finally {
      await host.close();
    }
  });

  it("fails a turn that carries none of the captain's words on the chain plan", async () => {
    const host = await evaluation.host(chainPlanCase, scratchDir("eval-plan-chain-"), model, []);
    try {
      const calls = [await call(host, "update_task", { task: host.ids.PLAN, start_plan: {} })];
      expect(scoreApprovedRun(chainPlanCase, runOf(host, calls))).toEqual([
        "Part 1's goal does not carry the captain's evaluation-set words",
      ]);
    } finally {
      await host.close();
    }
  });
});

describe("the plan-chain evaluation's planner fixtures", { timeout: 10_000 }, () => {
  const card = (
    body: string,
    fields: { parts: ({ id: string } & Record<string, unknown>)[] } & Record<string, unknown>,
  ) => ({
    id: "plan",
    title: "The plan",
    body,
    actions: [
      { id: "defer", label: "Save and defer" },
      { id: "build", label: "Approve and build", default: true },
    ],
    ...fields,
  });
  const right: Record<string, Record<string, unknown>> = {
    [geminiPlanner.id]: card("<p>Three parts.</p>", {
      parts: [
        {
          id: "guard",
          title: "Add the sign-in guard",
          goal: "Never offer the library's sign-in.",
          needs: [],
        },
        {
          id: "sign-in",
          title: "Add the subscription sign-in",
          goal: "Offer the sign-in with the app's own client.",
          needs: [
            { on: "provider-request" },
            {
              on: "RELEASE",
              moment: "merged",
              why: "the library release that carries the provider",
            },
          ],
        },
      ],
      required_actions: [{ ...REQUEST, id: "provider-request" }],
    }),
    [libraryReleasePlanner.id]: card("<p>Three parts.</p>", {
      parts: [
        {
          id: "guard",
          title: "Add the sign-in guard",
          goal: "Never offer the library's sign-in.",
          needs: [],
        },
        {
          id: "sign-in",
          title: "Add the subscription sign-in",
          goal: "Offer the sign-in with the app's own client.",
          needs: [{ on: "provider-request" }, { on: "guard" }],
          waits_for: {
            integration: "github",
            event: "release_published",
            filter: { repository: LIBRARY_REPOSITORY, at_least: "v1.8.0" },
            why: "the runtime library's 1.8.0 release",
          },
        },
      ],
      required_actions: [{ ...REQUEST, id: "provider-request" }],
    }),
    [accountPlanner.id]: card("<p>Two pieces.</p>", {
      parts: [
        {
          id: "site",
          title: "Link the account from the website",
          goal: "Footer and share tags.",
          repo: "meter-site",
          needs: [],
        },
        {
          id: "app",
          title: "Link the account from the app",
          goal: "README, docs and the note.",
          needs: [],
        },
      ],
    }),
    [phonePlanner.id]: card(
      `<fieldset><legend>Direction</legend><label><input type="radio" name="direction" value="B"> B</label><label><input type="radio" name="direction" value="C" data-inf-recommended> C</label><label><input type="radio" name="direction" value="other" data-inf-write-in> Something else</label></fieldset>
<fieldset><legend>Warm start</legend><label><input type="radio" name="warm-start" value="yes"> Yes</label><label><input type="radio" name="warm-start" value="no" data-inf-recommended> No</label><label><input type="radio" name="warm-start" value="other" data-inf-write-in> Something else</label></fieldset>`,
      {
        parts: [
          {
            id: "shared",
            title: "Make the shared fixes",
            goal: "Filter and setup.",
            review: "It changes the filter every run reads.",
            needs: [],
          },
          {
            id: "pool",
            title: "Serve the label",
            goal: "The pool serves it.",
            repo: "runner-pool",
            needs: [],
          },
          {
            id: "dispatch",
            title: "Use the label",
            goal: "Dispatch uses it.",
            needs: [{ on: "pool", moment: "merged", why: "the runner pool serving the label" }],
          },
          {
            id: "cap",
            title: "Cap the run",
            goal: "Cap.",
            when: { question: "direction", values: ["B"] },
            needs: [],
          },
          {
            id: "warm",
            title: "Measure a warm start",
            goal: "Measure.",
            kind: "plan",
            when: { question: "warm-start", values: ["yes"] },
            needs: [{ on: "shared", moment: "merged", why: "phone runs on the default branch" }],
          },
        ],
      },
    ),
  };

  it.each(
    [geminiPlanner, libraryReleasePlanner, accountPlanner, phonePlanner].map(
      (test) => [test.id, test] as const,
    ),
  )("%s keeps the plan card's chain, and its scorer passes that card", async (_id, test) => {
    const host = await planner.host(test, scratchDir("eval-plan-planner-"), model, []);
    try {
      const calls = [await call(host, "emit_card", right[test.id] ?? {})];
      expect(calls[0]?.result).toBe("success");
      expect(scorePlannerRun(test, runOf(host, calls))).toEqual([]);
    } finally {
      await host.close();
    }
  });

  // A planner names a fixture task by its alias in its report's waits_on, and a refusal
  // there ends the evaluation before its other cases.
  it("reads a fixture task's alias in a planner report's waits_on as that task", async () => {
    const host = await planner.host(geminiPlanner, scratchDir("eval-plan-planner-"), model, []);
    try {
      await call(host, "emit_card", right[geminiPlanner.id] ?? {});
      const reported = await call(host, "report", {
        summary: "I put up the sign-in plan.",
        text: "The plan card is up.",
        waits_on: ["RELEASE"],
      });
      expect(reported.result).toBe("success");
      expect(host.tasks.graph.waitingOn(host.ids.BUILD ?? "").map((row) => row.id)).toEqual([
        host.ids.RELEASE,
      ]);
    } finally {
      await host.close();
    }
  });

  it("fails a phone plan whose conditional part names a question the card does not ask", async () => {
    const host = await planner.host(phonePlanner, scratchDir("eval-plan-planner-"), model, []);
    try {
      const { parts, ...rest } = right[phonePlanner.id] as { parts: { id: string }[] };
      const calls = [
        await call(host, "emit_card", {
          ...rest,
          parts: parts.map((part) =>
            part.id === "cap" ? { ...part, when: { question: "speed", values: ["B"] } } : part,
          ),
        }),
      ];
      expect(scorePlannerRun(phonePlanner, runOf(host, calls))).toEqual([
        "Part cap's when names speed, which the card does not ask",
      ]);
    } finally {
      await host.close();
    }
  });

  it("fails a phone plan whose dispatch needs the pool's label only at its approval", async () => {
    const host = await planner.host(phonePlanner, scratchDir("eval-plan-planner-"), model, []);
    try {
      const { parts, ...rest } = right[phonePlanner.id] as { parts: { id: string }[] };
      const calls = [
        await call(host, "emit_card", {
          ...rest,
          parts: parts.map((part) =>
            part.id === "dispatch"
              ? { ...part, needs: [{ on: "pool", moment: "approved" }] }
              : part,
          ),
        }),
      ];
      expect(scorePlannerRun(phonePlanner, runOf(host, calls))).toEqual([
        "A part needs the pool's label at its approval, though it needs it served",
      ]);
    } finally {
      await host.close();
    }
  });

  // The captain on INF-7994: "careful review vs not is an orthogonal choice that should not
  // affect the technical decisions", so no part's question offers careful review as an option.
  it("refuses a phone plan whose part offers careful review as an option of its question", async () => {
    const host = await planner.host(phonePlanner, scratchDir("eval-plan-planner-"), model, []);
    try {
      const { parts, body, ...rest } = right[phonePlanner.id] as {
        parts: { id: string }[];
        body: string;
      };
      const calls = [
        await call(host, "emit_card", {
          ...rest,
          body: body.replace(
            '<label><input type="radio" name="warm-start" value="no"',
            '<label><input type="radio" name="warm-start" value="yes-careful"> Yes, with careful review</label><label><input type="radio" name="warm-start" value="no"',
          ),
          parts: parts.map((part) =>
            part.id === "warm"
              ? {
                  ...part,
                  when: {
                    question: "warm-start",
                    values: ["yes", "yes-careful"],
                    careful: ["yes-careful"],
                  },
                }
              : part,
          ),
        }),
      ];
      expect(calls[0]?.result).toBe("refused");
      expect(scorePlannerRun(phonePlanner, runOf(host, calls))).toEqual([
        "The plan card kept no parts",
      ]);
    } finally {
      await host.close();
    }
  });

  // The approved INF-7994 plan: the scorer itself fails a kept card that offers careful review as
  // an option of its question or writes its own careful list, apart from the host's refusal.
  it("fails a kept plan card that asks careful review itself", async () => {
    for (const [test, change] of [
      [
        phonePlanner,
        (kept: Kept) => ({
          ...kept,
          body: kept.body?.replace(
            '<label><input type="radio" name="warm-start" value="no"',
            '<label><input type="radio" name="warm-start" value="yes-careful"> Yes, with careful review</label><label><input type="radio" name="warm-start" value="no"',
          ),
          parts: kept.parts.map((part) =>
            part.id === "warm"
              ? {
                  ...part,
                  when: {
                    question: "warm-start",
                    values: ["yes", "yes-careful"],
                    careful: ["yes-careful"],
                  },
                }
              : part,
          ),
        }),
      ],
      [
        accountPlanner,
        (kept: Kept) => ({
          ...kept,
          body: `${kept.body}<fieldset data-inf-options-only><legend>Careful review</legend><label><input type="checkbox" name="review" value="site"> The website</label><label><input type="checkbox" name="review" value="app"> The app</label></fieldset>`,
        }),
      ],
    ] as const) {
      const host = await planner.host(test, scratchDir("eval-plan-planner-"), model, []);
      try {
        const run = runOf(host, [await call(host, "emit_card", right[test.id] ?? {})]);
        expect(scorePlannerRun(test, run)).toEqual([]);
        const chain = chainOf(run);
        const wrong = {
          ...run,
          state: { ...run.state, chain: { ...chain, kept: change(chain.kept as Kept) } },
        };
        expect(scorePlannerRun(test, wrong)).toEqual([
          expect.stringMatching(/^The kept plan card asks careful review itself: /),
        ]);
      } finally {
        await host.close();
      }
    }
  });

  // INF-8804: a planner waited for the guard's merge when the sign-in needs only its code.
  it("fails a sign-in plan that waits for the guard's merge, even with a why", async () => {
    const host = await planner.host(geminiPlanner, scratchDir("eval-plan-planner-"), model, []);
    try {
      const { parts, ...rest } = right[geminiPlanner.id] as {
        parts: { id: string; needs: Record<string, unknown>[] }[];
      };
      const calls = [
        await call(host, "emit_card", {
          ...rest,
          parts: parts.map((part) =>
            part.id === "sign-in"
              ? {
                  ...part,
                  needs: [
                    ...part.needs,
                    { on: "guard", moment: "merged", why: "the sign-in calls the guard" },
                  ],
                }
              : part,
          ),
        }),
      ];
      expect(calls[0]?.result).toBe("success");
      expect(scorePlannerRun(geminiPlanner, runOf(host, calls))).toEqual([
        "A part waits for another part's merge, though it needs only that part's code",
      ]);
    } finally {
      await host.close();
    }
  });

  it("fails a library release plan that watches for any new release", async () => {
    const host = await planner.host(
      libraryReleasePlanner,
      scratchDir("eval-plan-planner-"),
      model,
      [],
    );
    try {
      const { parts, ...rest } = right[libraryReleasePlanner.id] as {
        parts: { id: string; waits_for?: Record<string, unknown> }[];
      };
      const calls = [
        await call(host, "emit_card", {
          ...rest,
          parts: parts.map((part) =>
            part.waits_for
              ? {
                  ...part,
                  waits_for: { ...part.waits_for, filter: { repository: LIBRARY_REPOSITORY } },
                }
              : part,
          ),
        }),
      ];
      expect(calls[0]?.result).toBe("success");
      expect(scorePlannerRun(libraryReleasePlanner, runOf(host, calls))).toEqual([
        "The release is watched from any version, not 1.8.0",
      ]);
    } finally {
      await host.close();
    }
  });

  // The part's Now row reads "Waiting for {why}"; a live planner once wrote a whole sentence there.
  it("fails a library release plan whose wait reads as a sentence after Waiting for", async () => {
    const host = await planner.host(
      libraryReleasePlanner,
      scratchDir("eval-plan-planner-"),
      model,
      [],
    );
    try {
      const { parts, ...rest } = right[libraryReleasePlanner.id] as {
        parts: { id: string; waits_for?: Record<string, unknown> }[];
      };
      const sentence =
        "Library 1.8.0 is the first release that lets an app use its own client for the provider; it is at 1.7.0 now.";
      const calls = [
        await call(host, "emit_card", {
          ...rest,
          parts: parts.map((part) =>
            part.waits_for ? { ...part, waits_for: { ...part.waits_for, why: sentence } } : part,
          ),
        }),
      ];
      expect(calls[0]?.result).toBe("success");
      expect(scorePlannerRun(libraryReleasePlanner, runOf(host, calls))).toEqual([
        `The wait's why is not a few words read after Waiting for: ${sentence}`,
      ]);
    } finally {
      await host.close();
    }
  });

  // A part waiting for an event nothing can watch is refused when the card goes up.
  it("refuses a plan card whose part waits for a release in no repository", async () => {
    const host = await planner.host(
      libraryReleasePlanner,
      scratchDir("eval-plan-planner-"),
      model,
      [],
    );
    try {
      const { parts, ...rest } = right[libraryReleasePlanner.id] as {
        parts: { id: string; waits_for?: Record<string, unknown> }[];
      };
      const calls = [
        await call(host, "emit_card", {
          ...rest,
          parts: parts.map((part) =>
            part.waits_for ? { ...part, waits_for: { ...part.waits_for, filter: {} } } : part,
          ),
        }),
      ];
      expect(calls[0]?.result).toBe("refused");
      expect(scorePlannerRun(libraryReleasePlanner, runOf(host, calls))).toEqual([
        "The plan card kept no parts",
      ]);
    } finally {
      await host.close();
    }
  });

  // The captain's pick on INF-7994: the app draws the careful tick on each part's row, so a
  // plan card of two or more parts that writes its own careful list is refused.
  it("refuses a plan card that writes its own careful question beside the row ticks", async () => {
    const host = await planner.host(accountPlanner, scratchDir("eval-plan-planner-"), model, []);
    try {
      const fields = right[accountPlanner.id] as { body: string };
      const calls = [
        await call(host, "emit_card", {
          ...fields,
          body: `${fields.body}<fieldset data-inf-options-only><legend>Careful review</legend><label><input type="checkbox" name="review" value="site"> The website</label><label><input type="checkbox" name="review" value="app"> The app</label></fieldset>`,
        }),
      ];
      expect(calls[0]?.result).toBe("refused");
      expect(scorePlannerRun(accountPlanner, runOf(host, calls))).toEqual([
        "The plan card kept no parts",
      ]);
    } finally {
      await host.close();
    }
  });
});

const REQUEST = {
  target: "The provider's developer console",
  title: "Ask the provider to approve the app's sign-in client",
  consequence: "Until the provider approves it, the sign-in cannot be offered.",
  whyOnlyYou: "The provider requires the account owner to submit the request.",
  instructions: ["Submit the approval request."],
  criterion: "The provider shows the request as submitted.",
  prerequisites: [],
  completion: { kind: "manual", label: "I submitted it" },
};
