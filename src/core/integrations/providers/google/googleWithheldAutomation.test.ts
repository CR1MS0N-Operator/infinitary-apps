import { NOTICE_ACCEPTED } from "@shared/integrations";
import { afterEach, expect, it } from "vitest";
import { googleWorld, probeArrived } from "../../../../../tests/helpers/googleWorld";
import { allowIntegrationReads } from "../../../../../tests/helpers/integrationApprovals";
import { Scheduler } from "../../../orchestrator/scheduler";
import { renderWake } from "../../../orchestrator/wakes";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../../../storage/inboxStore";
import { ScheduleStore } from "../../../storage/scheduleStore";
import { GMAIL_MESSAGE_EVENT } from "../..";

/**
 * An automation on Google whose looks reach a first mate whose model cannot
 * read Google, driven through the real Scheduler, integrations service and
 * Google binding against the stand-in Google (`tests/helpers/googleStandIn.ts`).
 */

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const run of cleanup.splice(0).reverse()) await run();
});

const ARRIVING = {
  from: "Microsoft account team <account-security-noreply@accountprotection.microsoft.com>",
  subject: "Microsoft account security code",
  text: "Please use the following security code for the Microsoft account.",
  html: "<div>Please use the following security code for the Microsoft account.</div>",
};

async function signedIn() {
  const world = await googleWorld(cleanup);
  await world.integrations.signIn("google", NOTICE_ACCEPTED);
  await probeArrived(world);
  allowIntegrationReads(world.integrations);
  return world;
}

it("marks a mail watch failing at its first look once the first mate's model cannot read Google, and names it for the move", async () => {
  // INF-8950 finding 6, which the captain chose to build: a mail watch failed silently for
  // 56 minutes after the first mate moved to a model that keeps its own copy. The refusal is a
  // fixed fact, so the first refused look marks it failing, and a move names it at once.
  const { google, integrations, clock, db, seat } = await signedIn();
  const store = new ScheduleStore(db);
  const inbox = new InboxStore(db);
  const scheduler = new Scheduler({
    store,
    inbox,
    notify: (wake, origin) => inbox.enqueue(FIRSTMATE_RECIPIENT, wake, undefined, origin),
    broadcastEvent: () => {},
    now: () => clock.now,
    events: {
      find: (integration, event) => integrations.listenable(integration, event),
      look: (integration, event, cursor, filter) =>
        integrations.look(integration, event, cursor, filter),
    },
  });
  const rule = scheduler.create(
    { kind: "event", integration: "google", event: GMAIL_MESSAGE_EVENT.name },
    "Tell me when the identity check email arrives: {{events}}",
    true,
    "Watch for Microsoft identity check email",
  );
  // A hold's rule hands what arrives to its task, which reads Google on its own model.
  const held = scheduler.create(
    { kind: "event", integration: "google", event: GMAIL_MESSAGE_EVENT.name },
    "End the hold when the reply arrives: {{events}}",
    true,
    "Reply for the task",
    undefined,
    { task: "task-1" },
  );
  // Gmail's new mail is shared: the two rules split its cadence, so each looks every other turn.
  const look = async () => {
    for (let minute = 0; minute < GMAIL_MESSAGE_EVENT.every * 2; minute++) {
      clock.now += 60_000;
      scheduler.tick(clock.now);
      await scheduler.settled();
    }
  };
  await look();
  expect(scheduler.unservedByFirstmate()).toEqual([]);

  seat.undeletable = true;
  expect(scheduler.unservedByFirstmate()).toEqual([
    {
      id: rule.id,
      name: "Watch for Microsoft identity check email",
      integration: "Google",
      event: "A message arrives",
    },
  ]);
  google.deliver(ARRIVING);
  await look();
  const failing = scheduler.lookingFails(scheduler.rule(rule.id));
  expect(failing?.reason).toContain("Google is not read for the first mate on this model");
  expect(scheduler.lookingFails(scheduler.rule(held.id))).toBeUndefined();
  const told = inbox.allFor(FIRSTMATE_RECIPIENT).map(renderWake);
  expect(told).toEqual([
    expect.stringContaining(
      `[fm-op] the automation "Watch for Microsoft identity check email" (rule id ${rule.id}) gets nothing new: the app refused its look at Google for "A message arrives"`,
    ),
  ]);
  await look();
  expect(inbox.allFor(FIRSTMATE_RECIPIENT)).toHaveLength(1);

  // Back on a model that reads Google, the next look answers and clears it.
  seat.undeletable = false;
  await look();
  expect(scheduler.lookingFails(scheduler.rule(rule.id))).toBeUndefined();
  expect(scheduler.unservedByFirstmate()).toEqual([]);
});
