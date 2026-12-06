import type { CardAction } from "@shared/cards";
import type { FrameAnswer } from "@shared/plugins/bridge";
import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { draftStandIn, seededHome, subscribed } from "./freshHome";
import { bodyDrawn, inCardBody, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * The captain's choice on a revised card (INF-9066): "Re-pick the newest
 * recommendation where you have not touched the pick". A revision's draft
 * can reach the window while the earlier body is still on screen, and that
 * body cannot show an option only the revision adds. When the same draft
 * changes a question the body can show, the body's next reading must still
 * carry the new answer, never send the earlier pick back as the captain's.
 */

const CARD_ID = "card-draft-unshown";
const TITLE = "Choose where the survey starts";
const ACTIONS: CardAction[] = [{ id: "go", label: "Start the survey", default: true }];
const BODY = `
  <fieldset><legend>Which harbour?</legend>
    <label><input type="radio" name="harbour" value="north" data-inf-recommended> North Basin</label>
    <label><input type="radio" name="harbour" value="south"> South Basin</label>
  </fieldset>
  <fieldset><legend>Which boat?</legend>
    <label><input type="radio" name="boat" value="skiff" data-inf-recommended> Skiff</label>
    <label><input type="radio" name="boat" value="launch"> Launch</label>
  </fieldset>
  <label><input id="tide" type="checkbox" name="tide" value="yes"> Keep the tide table</label>`;
const NORTH: FrameAnswer = {
  name: "harbour",
  values: ["north"],
  labels: ["North Basin"],
  changed: false,
};
const SKIFF: FrameAnswer = { name: "boat", values: ["skiff"], labels: ["Skiff"], changed: false };
// The revision adds East Basin and recommends it, and recommends the launch.
const EAST: FrameAnswer = {
  name: "harbour",
  values: ["east"],
  labels: ["East Basin"],
  changed: true,
};
const LAUNCH: FrameAnswer = { name: "boat", values: ["launch"], labels: ["Launch"], changed: true };

const checked = (name: string, value: string) =>
  inCardBody(
    TITLE,
    (picked) =>
      (
        document.querySelector(
          `input[name="${picked.name}"][value="${picked.value}"]`,
        ) as HTMLInputElement
      ).checked,
    { name, value },
  );

test("a revised draft's answer the body on screen cannot show is never sent back as the earlier pick", async () => {
  const home = subscribed(
    await seededHome({ title: TITLE, body: BODY, actions: ACTIONS, answers: [NORTH, SKIFF] }),
  );
  const saved = home["inf:cards:drafts"];
  if (!Array.isArray(saved) || !saved[0]) throw new Error("The seeded home read no draft");
  const drafts = draftStandIn(saved);
  const bridge = fakeBridge(home);
  bridge.answer("inf:cards:seen-update", { ok: true });
  bridge.answer("inf:cards:draft", drafts.change);
  await openSize();
  await openWindow(bridge);
  await bodyDrawn(TITLE);
  await stageAtRest();
  await expect.poll(() => checked("harbour", "north")).toBe(true);

  bridge.push("inf:cards:draft", drafts.elsewhere(CARD_ID, { answers: [EAST, LAUNCH] }));
  await expect.poll(() => checked("boat", "launch")).toBe(true);

  // The captain's own pick afterwards goes once they pause; by then any
  // answer the window took as its own has gone too, since it changed first.
  await inCardBody(TITLE, () => (document.getElementById("tide") as HTMLInputElement).click());
  await expect
    .poll(() =>
      bridge
        .requests("inf:cards:draft")
        .some(([, sent]) => sent.answers?.some((answer) => answer.name === "tide")),
    )
    .toBe(true);
  const sentNames = bridge
    .requests("inf:cards:draft")
    .flatMap(([, sent]) => (sent.answers ?? []).map((answer) => answer.name));
  expect(sentNames).toEqual(["tide"]);
  expect(bridge.unanswered).toEqual([]);
});
