import { SMALLEST_WINDOW } from "@shared/smallestWindow";
import {
  STAGE_GREETING_STARTERS,
  STAGE_GREETING_STARTERS_LEAD,
  STAGE_GREETING_SUB,
  STAGE_GREETING_TITLE,
} from "@shared/stageGreeting";
import { WELCOME_FIRSTMATE_STARTER } from "@shared/welcome";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { intersects } from "./layout";
import { messageBox, messageBoxLocator } from "./prompt";
import { openSize, openWindow } from "./window";

/**
 * The empty-stage first-run greeting (INF-9573, part stage-greeting;
 * source: user feedback that the first answer hid behind the welcome):
 * shows on a stage-greeted profile while the gate is closed, no turn has
 * been accepted, and no card is up; drafts through beginDraft without
 * sending; fits the smallest window; leaves immediately on markFirstTurn.
 */
test("stage greeting renders, drafts outcome and migration starters, fits smallest window, and leaves on first turn", async () => {
  const home = subscribed(await freshHome());
  home["inf:app:first-run"] = {
    welcomedAt: 1000,
    firstTurnAt: null,
    welcomeState: "consumed",
    greetingState: "stage",
    gateOpen: false,
  };
  let chosenFolder: string | null = "/tmp/my-app";
  let pickerCalls = 0;
  let refuseSetup: string | null = null;
  const addedPaths: string[] = [];
  const bridge = fakeBridge({
    ...home,
    "inf:converse": () => ({ ok: true }),
    "inf:app:choose-folder": () => {
      pickerCalls += 1;
      return chosenFolder;
    },
    "inf:repos:setup": (req) => {
      if (refuseSetup) throw new Error(refuseSetup);
      if (req.kind === "adopt") addedPaths.push(req.path);
      return {
        repo: {
          id: "repo-1",
          name: "my-app",
          path: req.kind === "adopt" ? req.path : "/tmp/my-app",
          kind: "project",
          origin: null,
          host: null,
          delivery: "local-only",
          autonomy: false,
          rigor: null,
          runsOn: null,
          setupKind: "adopt",
        },
        created: true,
        initializedGit: false,
      };
    },
  });

  await openSize();
  await openWindow(bridge);

  await expect.poll(() => document.querySelector("[data-stage-greeting]")).not.toBeNull();
  const greeting = document.querySelector<HTMLElement>("[data-stage-greeting]") as HTMLElement;
  await expect.element(greeting).toBeVisible();
  expect(greeting.querySelector("[data-stage-greeting-title]")?.textContent).toBe(
    STAGE_GREETING_TITLE,
  );
  expect(greeting.querySelector("[data-stage-greeting-sub]")?.textContent).toBe(STAGE_GREETING_SUB);
  expect(greeting.querySelector("[data-stage-greeting-lead]")?.textContent).toBe(
    STAGE_GREETING_STARTERS_LEAD,
  );
  const starterLabels = [
    ...greeting.querySelectorAll("[data-stage-greeting-starters] [data-stage-starter]"),
  ].map((el) => el.textContent);
  expect(starterLabels).toEqual(STAGE_GREETING_STARTERS.map((s) => s.label));
  expect(greeting.querySelector("[data-stage-greeting-firstmate]")?.textContent).toContain(
    WELCOME_FIRSTMATE_STARTER.lead,
  );
  expect(greeting.querySelector('[data-stage-starter="firstmate"]')?.textContent).toBe(
    WELCOME_FIRSTMATE_STARTER.label,
  );

  // Smallest window fit: greeting stays clear of the prompt dock and shows all controls without clipping.
  await page.viewport(SMALLEST_WINDOW.width, SMALLEST_WINDOW.height);
  const dock = document.querySelector<HTMLElement>("[data-prompt-dock]") as HTMLElement;
  expect(intersects(greeting.getBoundingClientRect(), dock.getBoundingClientRect())).toBe(false);
  expect(greeting.scrollHeight).toBeLessThanOrEqual(greeting.clientHeight + 2);
  await openSize();

  const input = messageBox() as HTMLTextAreaElement;
  // Build starter drafts without sending.
  await userEvent.click(greeting.querySelector('[data-stage-starter="build"]') as HTMLElement);
  expect(input.value).toBe("Build me ");

  // Clone starter replaces the previous starter prefix.
  await userEvent.click(greeting.querySelector('[data-stage-starter="clone"]') as HTMLElement);
  expect(input.value).toBe("Clone the project at ");

  // Find starter replaces the previous starter prefix.
  await userEvent.click(greeting.querySelector('[data-stage-starter="find"]') as HTMLElement);
  expect(input.value).toBe("Find out ");

  // Work in a folder opens picker, adds folder, and drafts "In <project>, ".
  await userEvent.click(greeting.querySelector('[data-stage-starter="folder"]') as HTMLElement);
  await expect.poll(() => input.value).toBe("In my-app, ");
  expect(addedPaths).toEqual(["/tmp/my-app"]);

  // Cancelling the folder picker leaves the box unchanged.
  chosenFolder = null;
  await userEvent.click(greeting.querySelector('[data-stage-starter="folder"]') as HTMLElement);
  expect(input.value).toBe("In my-app, ");

  // Move my projects over opens picker and drafts migration ask with path.
  chosenFolder = "/tmp/old-firstmate";
  await userEvent.click(greeting.querySelector('[data-stage-starter="firstmate"]') as HTMLElement);
  await expect
    .poll(() => input.value)
    .toBe("Move my projects over from the kunchenguid/firstmate folder at /tmp/old-firstmate");

  // Picker refusal shows its error while keeping the greeting visible and leaving the box unchanged.
  await userEvent.clear(messageBoxLocator());
  chosenFolder = "/tmp/unreadable";
  refuseSetup = "Folder is not readable";
  await userEvent.click(greeting.querySelector('[data-stage-starter="folder"]') as HTMLElement);
  await expect
    .poll(() => greeting.querySelector("[data-stage-greeting-error]")?.textContent)
    .toContain("Folder is not readable");
  expect(document.querySelector("[data-stage-greeting]")).not.toBeNull();
  expect(input.value).toBe("");
  expect(bridge.requests("inf:converse")).toHaveLength(0);
  refuseSetup = null;

  // On a view of another computer, folder and firstmate starters draft words alone without opening the picker.
  pickerCalls = 0;
  bridge.push("inf:devices:this-mac", {
    role: "view",
    name: "Mac mini",
    address: "192.168.1.30",
    joinedAt: 0,
    contact: "in-reach",
    readOnly: null,
    heardAt: null,
    caughtUp: 1,
  });
  await userEvent.click(greeting.querySelector('[data-stage-starter="folder"]') as HTMLElement);
  await expect.poll(() => input.value).toBe("Work in the folder ");
  expect(pickerCalls).toBe(0);
  await userEvent.click(greeting.querySelector('[data-stage-starter="firstmate"]') as HTMLElement);
  await expect.poll(() => input.value).toBe(WELCOME_FIRSTMATE_STARTER.words);
  expect(pickerCalls).toBe(0);
  expect(bridge.requests("inf:converse")).toHaveLength(0);

  // While the message box is held (mainMessageRefusal), starter presses do nothing.
  await userEvent.clear(messageBoxLocator());
  useShellStore.setState({ recording: true });
  await userEvent.click(greeting.querySelector('[data-stage-starter="build"]') as HTMLElement);
  await userEvent.click(greeting.querySelector('[data-stage-starter="firstmate"]') as HTMLElement);
  expect(input.value).toBe("");
  expect(bridge.requests("inf:converse")).toHaveLength(0);
  useShellStore.setState({ recording: false });
  await userEvent.click(greeting.querySelector('[data-stage-starter="build"]') as HTMLElement);
  expect(input.value).toBe("Build me ");

  // First accepted turn clears the stage greeting immediately.
  await userEvent.click(messageBoxLocator());
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => document.querySelector("[data-stage-greeting]")).toBeNull();
});
