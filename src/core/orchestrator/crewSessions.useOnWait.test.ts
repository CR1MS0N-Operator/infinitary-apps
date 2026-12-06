/**
 * The Use on wait on a computer that runs work (docs/subscriptions-tab.md,
 * "Use on"): that computer's refusal and routing share one decision on
 * saying it, driven through a real CrewSupervisor over the real Router and
 * ModelSlots record, with that computer's opens and turns stood in.
 */
import { UseOnLeftOut } from "@shared/accountUseOn";
import { offeringKey } from "@shared/modelSlots";
import { placementUseOnWait } from "@shared/placement";
import { expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import {
  luna,
  realRouting,
  servedThere,
  sol,
  startedOnSol,
  terra,
  waitNotes,
} from "../../../tests/helpers/leftModelWorld";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import { type CrewMachines, NothingOpenedThere, UseOnRefusal } from "../placed/crewMachines";
import type { Router } from "../routing/router";
import type { AccountAttachment } from "./crewSupervisorOptions";

fakeCrewTimersEachTest();

// The captain's Use on ask (docs/subscriptions-tab.md, "Use on"), on a computer that runs work:
// its wait is said once whether that computer's refusal or routing finds it first, and said again
// only after the task opened a conversation there.
it("says the Use on wait once across a computer's refusal and routing, in either order", async () => {
  const routing = realRouting([sol, terra, luna]);
  const crewmate = fakeCrewmate({ model: sol });
  const h = setup(crewmate, { realRouter: routing.make });
  const taskId = await startedOnSol(h, crewmate);
  h.tasks.placement.setDevice(taskId, "mini");
  // Whether this home has heard that computer's account leave the project out.
  let heard = false;
  // Whether that computer refuses its turns and opens for Use on (`UseOnRefusal`, `bindHere`).
  let refuses = false;
  let on = sol;
  const sessions: ReturnType<typeof fakeCrewmate>[] = [];
  const open = vi.fn(async () => {
    if (refuses) throw new NothingOpenedThere(new UseOnLeftOut().message, true);
    const opened = fakeCrewmate({ model: on });
    sessions.push(opened);
    const prompt = opened.prompt;
    opened.prompt = (...args) =>
      refuses ? Promise.reject(new UseOnRefusal(taskId)) : prompt(...args);
    return opened;
  });
  const factory = { backend: "pi" as const, controlProfile: PI_CONTROL_PROFILE, open };
  const both = [sol, luna];
  const machines = {
    computers: () => [],
    folders: () => ({ work: "/work/wt", sessions: "/work/sessions" }),
    factories: () => ({ pi: factory }),
    ready: () => true,
    nameOf: () => "Mac mini",
    placeOf: () => ({ where: "on Mac mini", name: "Mac mini" }),
    servingAccount: () => "there-codex",
    accountOf: () => undefined,
    // It has said its sign-ins since this Mac started, so a reopen asks its selector.
    signInsOf: async () => ({ providers: [], accounts: [], quota: null }),
    cutOffOf: () => undefined,
    knows: () => false,
    served: async () =>
      servedThere({
        available: heard ? [] : both,
        leftOut: heard ? both.filter((model) => model !== on) : [],
        catalog: both.map((model) => ({
          provider: "codex",
          id: model.id,
          label: model.id,
          effectivePercentRemaining: 80,
        })),
        accounts: new Map([["openai-codex", "there-codex"]]),
        modelAccounts: new Map(both.map((model) => [offeringKey(model), "there-codex"])),
        servedBy: new Map(both.map((model) => [offeringKey(model), new Set(["there-codex"])])),
        servesNow: (account) => account === "there-codex",
      }),
  } as unknown as CrewMachines;
  const notes: string[] = [];
  // What a pick there reads changes once this home hears the limit (`servingState`).
  const accounts: AccountAttachment = {
    selectForSpawn: async () => undefined,
    reselectForResume: async (_taskId, held) => ({
      ...(held ? { accountId: held } : {}),
      changed: false,
    }),
    labelOf: () => "there-codex",
    servingState: () => String(heard),
  };
  const relaunched = reboot(h, vi.fn(), {
    router: h.router as unknown as Router,
    machines,
    accounts,
    broadcastEvent: (event) => {
      if (event.type === "firstmate_note" && event.taskId === taskId) notes.push(event.text);
    },
  });
  const words = placementUseOnWait(h.tasks.get(taskId)?.projectId ?? "").words;
  const said = () => [...notes, ...waitNotes(h, taskId)].filter((line) => line.includes(words));
  const steer = async (text: string) => {
    await relaunched.steer.steerCrewmate(taskId, text).catch(() => undefined);
    await tick();
    await tick();
  };
  await steer("open it");
  expect(open).toHaveBeenCalledTimes(1);
  sessions[0]?.finishPrompt();
  await tick();

  // Limited there before this home hears: the turn is refused and let go, its reopen refused too,
  // which says the wait; routing then hears the limit and stays quiet.
  refuses = true;
  await steer("carry on");
  await relaunched.watch.sweepTaskLane(taskId, Date.now());
  await tick();
  expect(open).toHaveBeenCalledTimes(2);
  expect(said()).toHaveLength(1);
  routing.takeOffEveryLevel(sol);
  routing.placeHigh(luna);
  heard = true;
  expect(await relaunched.reopenModel(taskId, "mini", false)).toBe("wait");
  expect(said()).toHaveLength(1);

  // Allowed again: the task opens there on Luna.
  heard = false;
  refuses = false;
  on = luna;
  await steer("go on");
  expect(open).toHaveBeenCalledTimes(3);
  expect(sessions[1]?.promptCalls.join("\n")).toContain("carry on");
  sessions[1]?.finishPrompt();
  await tick();

  // Limited again: routing finds it first and says it, then the computer's refusal stays quiet.
  routing.takeOffEveryLevel(luna);
  routing.placeHigh(sol);
  heard = true;
  expect(await relaunched.reopenModel(taskId, "mini", false)).toBe("wait");
  expect(said()).toHaveLength(2);
  routing.placeHigh(luna);
  heard = false;
  refuses = true;
  await steer("and the docs");
  await relaunched.watch.sweepTaskLane(taskId, Date.now() + 120_000);
  await tick();
  expect(open).toHaveBeenCalledTimes(4);
  expect(said()).toHaveLength(2);

  // Allowed again, it reopens on Luna with no move; limited once more, routing says it again.
  refuses = false;
  await steer("go on again");
  expect(open).toHaveBeenCalledTimes(5);
  expect(sessions[2]?.promptCalls.join("\n")).toContain("and the docs");
  sessions[2]?.finishPrompt();
  await tick();
  routing.takeOffEveryLevel(luna);
  heard = true;
  expect(await relaunched.reopenModel(taskId, "mini", false)).toBe("wait");
  expect(said()).toHaveLength(3);
  await relaunched.disposeAll();
});
