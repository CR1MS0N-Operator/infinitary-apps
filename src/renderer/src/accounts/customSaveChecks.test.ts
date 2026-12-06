import type { CustomApiView } from "@shared/customApi";
import { expect, it } from "vitest";
import { checkForSave } from "./customSaveChecks";

// INF-8364's plan, parts 2 and 4 together: on Use from the first mate's
// computer, Save "then fully checks the first model the home checked" before
// the other models take the home's checks, while the models that still need
// a check there run several at once.

type Model = CustomApiView["models"][number];
const HOME_CHECKED = ["alpha", "beta", "gamma"];
const OWN = ["delta", "epsilon", "zeta", "eta", "theta"];

/**
 * The owner's check as Use sees it at a gateway on the private network: each
 * check answers after the others sent beside it have started, and once the
 * first model the home checked passes, the other models the home checked
 * count without a check of their own (`borrowHomeChecks`). The model in
 * `refuseOnce` is refused for rate limits on its first check, with a
 * Retry-After of one second.
 */
function owner(refuseOnce?: string) {
  const checked = new Set<string>();
  const refused = new Set<string>();
  const started: { model: string; inFlight: number }[] = [];
  let inFlight = 0;
  const view = (): CustomApiView =>
    ({
      draftId: "draft-use",
      mode: "private",
      models: [...HOME_CHECKED, ...OWN].map(
        (id) =>
          (refused.has(id) && !checked.has(id)
            ? { id, checked: false, category: "rate-limit", status: 429, retryAfterMs: 1000 }
            : { id, checked: checked.has(id) }) as Model,
      ),
    }) as CustomApiView;
  const check = async (_draftId: string, modelId: string) => {
    inFlight += 1;
    started.push({ model: modelId, inFlight });
    await new Promise((resolve) => setTimeout(resolve, 5));
    inFlight -= 1;
    if (modelId === refuseOnce && !refused.has(modelId)) {
      refused.add(modelId);
      return view();
    }
    checked.add(modelId);
    if (modelId === "alpha") for (const id of HOME_CHECKED) checked.add(id);
    return view();
  };
  return { check, started };
}

it("checks the home's first model alone, sends no check for a model that then takes the home's check, and checks the rest at most four at once", async () => {
  const { check, started } = owner();
  const rows = [...HOME_CHECKED, ...OWN].map((id) => ({ id }));
  const passed: string[] = [];
  let counted = 0;
  await checkForSave(
    rows,
    { draftId: "draft-use", mode: "private" },
    check,
    { address: "https://gateway.internal.example/v1" },
    {
      running: () => {},
      passed: (row) => passed.push(row.id),
      failed: (row) => expect.fail(`${row.id} failed`),
      counted: (done) => {
        counted = done;
      },
    },
    true,
  );

  expect(started[0]).toEqual({ model: "alpha", inFlight: 1 });
  expect(started.map((entry) => entry.model).sort()).toEqual(["alpha", ...OWN].sort());
  expect(Math.max(...started.map((entry) => entry.inFlight))).toBe(4);
  expect(passed.sort()).toEqual(rows.map((row) => row.id).sort());
  expect(counted).toBe(rows.length);
});

it("checks the rest one at a time after the home's first model is refused once for rate limits and then passes", async () => {
  // The goal: "A rate-limit refusal drops the run to one model at a time ...
  // then tries that model once more"; only an address or key failure stops
  // every check.
  const { check, started } = owner("alpha");
  const rows = [...HOME_CHECKED, ...OWN].map((id) => ({ id }));
  const passed: string[] = [];
  await checkForSave(
    rows,
    { draftId: "draft-use", mode: "private" },
    check,
    { address: "https://gateway.internal.example/v1" },
    {
      running: () => {},
      passed: (row) => passed.push(row.id),
      failed: (row) => expect.fail(`${row.id} failed`),
      counted: () => {},
    },
    true,
  );

  expect(started.map((entry) => entry.model)).toEqual(["alpha", "alpha", ...OWN]);
  expect(started.map((entry) => entry.inFlight)).toEqual(started.map(() => 1));
  expect(passed.sort()).toEqual(rows.map((row) => row.id).sort());
});
