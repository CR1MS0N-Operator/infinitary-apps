import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { ComputerSignIns } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { narrowServedThere } from "../models/piAccountLists";
import {
  chooseGeminiModel,
  isOfferedAntigravityModel,
  type OfferedModel,
  openingThinking,
  thinkingChoiceOf,
  toolNameOf,
} from "./acpReading";
import { AntigravityOffers } from "./antigravityModels";

/**
 * Intent: INF-3776's approved plan - an Antigravity crewmate's Activity
 * names the app's own tools as the app names them, however the program
 * prefixes an MCP tool, and the crewmate runs on Gemini models only at the
 * thinking level its care asks for.
 */

const OWN = new Set(["report", "emit_card", "card", "note_progress"]);

describe("the tool a call names", () => {
  it("reads the app's tool through each prefix the program may give it, longest name first", () => {
    expect(toolNameOf({ title: "infinitary/report" }, OWN)).toBe("report");
    expect(toolNameOf({ title: "mcp_infinitary_emit_card" }, OWN)).toBe("emit_card");
    expect(toolNameOf({ title: "infinitary.note_progress" }, OWN)).toBe("note_progress");
    expect(toolNameOf({ title: "x", rawInput: { name: "infinitary:card" } }, OWN)).toBe("card");
    // A name that only ends in an app tool's name, with no server before it, is not one.
    expect(toolNameOf({ title: "postcard", kind: "other" }, OWN)).toBe("postcard");
  });

  it("names the program's own tools by their kind, in the Pi dialect's words", () => {
    expect(toolNameOf({ title: "Run pnpm test", kind: "execute" }, OWN)).toBe("bash");
    expect(toolNameOf({ title: "Read a.ts", kind: "read" }, OWN)).toBe("read");
    expect(toolNameOf({ title: "Edit a.ts", kind: "edit" }, OWN)).toBe("edit");
    expect(toolNameOf({ title: "Search", kind: "search" }, OWN)).toBe("search");
  });
});

describe("the model a session runs on", () => {
  const gemini = { id: "gemini-3-pro", name: "Gemini 3 Pro" };
  const flash = { id: "gemini-3-flash", name: "Gemini 3 Flash" };
  const other = { id: "gpt-oss-120b", name: "GPT-OSS 120B" };

  it("keeps the program's current model when it is Gemini, else takes the first Gemini one", () => {
    expect(
      chooseGeminiModel({ current: flash.id, offered: [other, gemini, flash] }, undefined),
    ).toBe(flash);
    expect(
      chooseGeminiModel({ current: other.id, offered: [other, gemini, flash] }, undefined),
    ).toBe(gemini);
  });

  it("keeps the program's own model when it lists none, only when that one is Gemini", () => {
    expect(chooseGeminiModel({ current: gemini.id, offered: [] }, undefined)).toEqual({
      id: gemini.id,
      name: gemini.id,
    });
    // A reattach asks for the model it ran on, the program's own here.
    expect(chooseGeminiModel({ current: gemini.id, offered: [] }, gemini.id)).toEqual({
      id: gemini.id,
      name: gemini.id,
    });
    expect(chooseGeminiModel({ current: other.id, offered: [] }, undefined)).toBe(
      `Infinitary runs Antigravity on Gemini models only, and ${other.id} is not one.`,
    );
  });

  it("refuses a model the sign-in does not offer", () => {
    expect(chooseGeminiModel({ current: gemini.id, offered: [gemini] }, "gemini-9")).toBe(
      "Antigravity does not offer the model gemini-9 on this sign-in.",
    );
  });

  // Intent: captain's ask (INF-9508) - hard code hide the "orchestrator" models from Antigravity.
  const recordedOffer: OfferedModel[] = [
    { id: "gemini-4-neon", name: "Gemini 4 Neon" },
    { id: "gemini-4-carbon", name: "Gemini 4 Carbon" },
    { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
    { id: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
    { id: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)" },
    { id: "gemini-pro-orchestrator-argon", name: "Orchestrator (Argon)" },
  ];

  it("excludes Antigravity Orchestrator models from the recorded six-model offer", () => {
    expect(recordedOffer.filter(isOfferedAntigravityModel)).toEqual([
      { id: "gemini-4-neon", name: "Gemini 4 Neon" },
      { id: "gemini-4-carbon", name: "Gemini 4 Carbon" },
      { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
    ]);
  });

  it("keeps three of the six recorded models in AntigravityOffers", async () => {
    const offers = new AntigravityOffers(() => 1000);
    expect(offers.note("acct-1", recordedOffer)).toBe(true);
    const read = await offers.reader()({
      accountId: "acct-1",
      providerId: ANTIGRAVITY_PROVIDER_ID,
    });
    expect(read).toEqual({
      status: "ok",
      models: [
        { id: "gemini-4-neon", name: "Gemini 4 Neon" },
        { id: "gemini-4-carbon", name: "Gemini 4 Carbon" },
        { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
      ],
    });
  });

  it("refuses a wanted Orchestrator with Orchestrator words and moves off an Orchestrator default", () => {
    const orch = { id: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" };
    const neon = { id: "gemini-4-neon", name: "Gemini 4 Neon" };
    expect(chooseGeminiModel({ current: orch.id, offered: recordedOffer }, orch.id)).toBe(
      "Orchestrator (Neon) works only inside Antigravity, so Infinitary cannot run it.",
    );
    expect(
      chooseGeminiModel({ current: neon.id, offered: recordedOffer.slice(0, 3) }, orch.id),
    ).toBe(`${orch.id} works only inside Antigravity, so Infinitary cannot run it.`);
    expect(chooseGeminiModel({ current: orch.id, offered: recordedOffer }, undefined)).toEqual(
      neon,
    );
    expect(chooseGeminiModel({ current: orch.id, offered: [] }, undefined)).toBe(
      `${orch.id} works only inside Antigravity, so Infinitary cannot run it.`,
    );
  });

  it("drops Orchestrator models when narrowing a paired work computer's Antigravity list", () => {
    const signIns: ComputerSignIns = {
      providers: [],
      quota: null,
      accounts: [
        {
          id: "acct-remote-agy",
          providerId: ANTIGRAVITY_PROVIDER_ID,
          kind: "subscription_oauth",
          label: "Personal",
          enabled: true,
          connected: true,
          pinned: false,
          createdAt: 1,
        },
      ],
      served: [
        {
          accountId: "acct-remote-agy",
          models: recordedOffer.map((model) => ({
            provider: ANTIGRAVITY_PROVIDER_ID,
            id: model.id,
            name: model.name,
          })),
        },
      ],
    };
    const narrowed = narrowServedThere(signIns);
    expect(narrowed?.served?.[0]?.models.map((model) => model.id)).toEqual([
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-4-hydrogen",
    ]);
  });

  // Formal verification (property test, fixed seed): no offered model whose id
  // or name holds the word "orchestrator" (any case) may reach an account's
  // served list, a paired work computer's narrowed list, or a session choice.
  it("never lets any Orchestrator offer reach an account's list or a session (property)", async () => {
    const next = seededRandom(0x9508a11c);
    const idPrefixes = ["gemini-4-", "gemini-pro-", "GEMINI-", "claude-", "gpt-", ""];
    const orchVariants = [
      "orchestrator",
      "Orchestrator",
      "ORCHESTRATOR",
      "OrChEsTrAtOr",
      "pro-orchestrator-neon",
      "orchestrator_v2",
    ];
    const cleanSuffixes = ["neon", "carbon", "hydrogen", "flash", "pro", "3-neon", ""];
    const namePrefixes = ["Gemini 4 ", "Gemini ", "Claude ", ""];
    const hasOrch = (model: OfferedModel) =>
      model.id.toLowerCase().includes("orchestrator") ||
      model.name.toLowerCase().includes("orchestrator");

    const makeModel = (): OfferedModel => {
      const orchInId = next() < 0.35;
      const orchInName = next() < 0.35;
      const id =
        pickFrom(next, idPrefixes) +
        (orchInId ? pickFrom(next, orchVariants) : pickFrom(next, cleanSuffixes));
      const name =
        pickFrom(next, namePrefixes) +
        (orchInName ? pickFrom(next, orchVariants) : pickFrom(next, cleanSuffixes));
      return { id: id || "gemini-empty", name };
    };

    const CASES = Number(process.env.FV_WIDE_CASES ?? 2000);
    for (let i = 0; i < CASES; i++) {
      const count = Math.floor(next() * 8);
      const offered: OfferedModel[] = Array.from({ length: count }, makeModel);
      const current =
        offered.length > 0 && next() < 0.8 ? pickFrom(next, offered).id : makeModel().id;

      // 1. Account offers list
      const offers = new AntigravityOffers(() => i);
      offers.note("acct", offered);
      const read = await offers.reader()({
        accountId: "acct",
        providerId: ANTIGRAVITY_PROVIDER_ID,
      });
      if (read.status === "ok") {
        for (const kept of read.models) {
          expect(hasOrch({ id: kept.id, name: kept.name ?? kept.id })).toBe(false);
        }
      }

      // 2. Session model choice (default and explicit wanted)
      const pickedDefault = chooseGeminiModel({ current, offered }, undefined);
      if (typeof pickedDefault !== "string") {
        expect(hasOrch(pickedDefault)).toBe(false);
      }
      const wantedCandidate =
        offered.length > 0 && next() < 0.7 ? pickFrom(next, offered) : makeModel();
      const pickedWanted = chooseGeminiModel({ current, offered }, wantedCandidate.id);
      if (typeof pickedWanted !== "string") {
        expect(hasOrch(pickedWanted)).toBe(false);
      }

      // 3. Paired work computer narrowing at the home
      const remote: ComputerSignIns = {
        providers: [],
        quota: null,
        accounts: [
          {
            id: "acct-r",
            providerId: ANTIGRAVITY_PROVIDER_ID,
            kind: "subscription_oauth",
            label: "Work",
            enabled: true,
            connected: true,
            pinned: false,
            createdAt: 1,
          },
        ],
        served: [
          {
            accountId: "acct-r",
            models: offered.map((model) => ({
              provider: ANTIGRAVITY_PROVIDER_ID,
              id: model.id,
              name: model.name,
            })),
          },
        ],
      };
      const narrowed = narrowServedThere(remote);
      for (const kept of narrowed?.served?.[0]?.models ?? []) {
        expect(hasOrch({ id: kept.id, name: kept.name ?? kept.id })).toBe(false);
      }
    }
  });
});

describe("the thinking level a session opens at", () => {
  const offered = {
    configOptions: [
      {
        id: "thinking",
        category: "thought_level",
        type: "select",
        currentValue: "low",
        options: [
          { value: "low", name: "Low" },
          { value: "high", name: "High" },
        ],
      },
    ],
  };

  it("takes the asked level or the nearest below it, one lower for Quick care", () => {
    const choice = thinkingChoiceOf(offered);
    expect(openingThinking(choice, "high", false)).toEqual({
      reasoning: { level: "high" },
      value: "high",
    });
    expect(openingThinking(choice, "medium", false).value).toBe("low");
    expect(openingThinking(choice, "high", true).value).toBe("low");
  });

  it("leaves the model's own level when the session offers none", () => {
    expect(openingThinking(thinkingChoiceOf({}), "high", false)).toEqual({
      reasoning: { level: "default" },
    });
  });
});
