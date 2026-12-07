import type { PiModelRefView } from "@shared/quota";
import type { WorkKind, WorkShape } from "@shared/routingPolicy";
import { describe, expect, it } from "vitest";
import type { QuotaService } from "../quota/quotaService";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { Router } from "./router";

// Intent: the captain's ask to pin the model that reviews their work and the model that plans,
// as the answer to that ask states its two rules over the real router:
// 1. A pin a sign-in here serves takes every task of its role - the review's pin every review,
//    the plan's pin every task the first mate sorts as a plan on the ordinary bucket (R2) - above
//    a saved pin and even when little of its allowance is left. A plan that asks for premium
//    (R1a), escalates (R1b), declares an intelligence (R11) or delivers an operation (R12) keeps
//    its own rule and never reads the plan pin.
// 2. A pin a sign-in here does not serve, and a pin of the other role, change nothing: the task
//    routes exactly as it would with no role pin at all, and the record says why the pin was
//    passed over.
// Each case is one of the pins, one saved pin and one allowance, decided for every kind of task
// beside a router with no role pin to compare against.

const TERRA: PiModelRefView = { provider: "openai-codex", id: "gpt-5.6-terra" };
const OPUS: PiModelRefView = { provider: "anthropic-claude", id: "claude-opus-5-5" };
const UNSERVED: PiModelRefView = { provider: "xai", id: "grok-5" };
const SAVED: readonly (PiModelRefView | null)[] = [null, TERRA, OPUS];
const PINS: readonly PiModelRefView[] = [TERRA, OPUS, UNSERVED];
const ALLOWANCES = [80, 0] as const;
const KINDS: readonly WorkKind[] = [
  "plan",
  "research",
  "retrieval",
  "reproduce",
  "implement",
  "fix",
  "chore",
  "review",
  "unclear",
];

const shape = (kind: WorkKind): WorkShape => ({ kind, kind_source: "classifier:test" });

function quotaFor(percent: number): QuotaService {
  return {
    latestModels: () => ({
      generatedAt: "now",
      models: [
        { provider: "codex", id: TERRA.id, label: "terra", effectivePercentRemaining: percent },
        { provider: "claude", id: OPUS.id, label: "opus", effectivePercentRemaining: percent },
      ],
    }),
    latest: () => undefined,
  } as unknown as QuotaService;
}

/** A router over its own store, so two of them cannot see each other's decisions. */
function routerOver(
  role: "review" | "plan" | null,
  pin: PiModelRefView | null,
  savedPin: PiModelRefView | null,
  percent: number,
) {
  const db = openInMemoryDatabase();
  const settings = new SettingsStore(db);
  if (savedPin)
    settings.setRoutingSettings({
      ...settings.getRoutingSettings(),
      pins: [{ provider: savedPin.provider, id: savedPin.id }],
    });
  if (role && pin) settings.setRoleModel(role, pin);
  const router = new Router({
    decisions: new DecisionStore(db),
    settings,
    quota: quotaFor(percent),
    availableModels: () => [TERRA, OPUS],
  });
  const decide = (id: string, kind: WorkKind) =>
    router.decide(id, "the task's own words", shape(kind), {
      placed: { work: [], samples: [], charges: {} },
    });
  const reasons = (id: string) => {
    const rows = db
      .prepare("SELECT reasons_json FROM routing_decisions WHERE task_id = ?")
      .all(id) as { reasons_json: string }[];
    // One decision per task id here, so a second row would mean this read had
    // silently kept the first and the per-kind checks proved nothing.
    expect(rows, `one routing row for ${id}`).toHaveLength(1);
    const [row] = rows as [{ reasons_json: string }];
    return (JSON.parse(row.reasons_json) as string[]).join(" ");
  };
  return { decide, reasons };
}

describe("Router, a pinned role model over every kind", () => {
  for (const role of ["review", "plan"] as const) {
    for (const pin of PINS) {
      for (const savedPin of SAVED) {
        for (const percent of ALLOWANCES) {
          const served = pin !== UNSERVED;
          const name = `${role} pin ${pin.provider}/${pin.id}, saved pin ${
            savedPin ? `${savedPin.provider}/${savedPin.id}` : "none"
          }, ${percent}% allowance`;
          it(`holds for ${name}`, () => {
            const pinned = routerOver(role, pin, savedPin, percent);
            const plain = routerOver(null, null, savedPin, percent);
            for (const kind of KINDS) {
              const id = `${kind}`;
              const chose = pinned.decide(id, kind);
              const without = plain.decide(id, kind);
              const record = pinned.reasons(id);
              const takesIt = served && kind === role;
              if (takesIt) {
                expect(chose?.choice, `${name}, a ${kind}`).toEqual(pin);
                expect(record, `${name}, a ${kind}`).toContain(
                  `the ${role} model pinned in Settings, ${pin.provider}/${pin.id}, took it`,
                );
              } else {
                expect(chose?.choice, `${name}, a ${kind}`).toEqual(without?.choice);
                expect(chose?.rule, `${name}, a ${kind}`).toEqual(without?.rule);
              }
              // A pin is read only for its own role's tasks, so only those
              // name it in the record.
              if (!served && kind === role)
                expect(record, `${name}, a ${kind}`).toContain(
                  `could not take it: no sign-in here serves it`,
                );
            }
          });
        }
      }
    }
  }
});
