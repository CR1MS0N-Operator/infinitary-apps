import type { Slot } from "@shared/quota";
import { describe, expect, it, vi } from "vitest";
import {
  type FakeSession,
  fakeClockEachTest,
  fakeSession,
  setup,
  tick,
} from "../../../tests/helpers/firstmateHarness";
import { pngImage } from "../../../tests/helpers/images";
import type { SessionSpec } from "../session/session";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { FIRSTMATE_FAILURE_CARD_ID, FIRSTMATE_PICTURES_CARD_ID } from "./hostCards";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

const TEXT_ONLY = { provider: "openrouter", id: "deepseek/deepseek-v4-pro" };
const OTHER_TEXT_ONLY = { provider: "openrouter", id: "moonshotai/kimi-k3" };
const READER = { provider: "openrouter", id: "google/gemini-3.5-flash" };
/** A vision model the captain's own computer answers, so a picture it reads stays here. */
const LOCAL_READER = { provider: "fm-local-fleet", id: "lfm3-vl-2b" };
const WORDS_ONLY = new Set([TEXT_ONLY.id, OTHER_TEXT_ONLY.id]);
const NAMES: Record<string, string> = {
  [TEXT_ONLY.id]: "DeepSeek V4 Pro",
  [OTHER_TEXT_ONLY.id]: "Kimi K3",
  [READER.id]: "Gemini 3.5 Flash",
  [LOCAL_READER.id]: "LFM3 Vision",
};
const EVERY_SLOT: Slot[] = ["low", "medium", "high"];

/**
 * An OpenRouter-style install: a model that reads words only and one that
 * reads pictures, the seat opening a session on whichever model it binds.
 */
function install(
  options: {
    available?: { provider: string; id: string }[];
    slots?: Record<string, Slot[]>;
    firstmate?: { provider: string; id: string };
    /** Which model a program on this computer answers; omitted means none. */
    onThisComputer?: (ref: { provider: string; id: string }) => boolean;
  } = {},
) {
  const sessions: FakeSession[] = [];
  const f = setup({
    availableModels: () => options.available ?? [TEXT_ONLY, READER],
    slotsOf: (ref) => options.slots?.[ref.id] ?? EVERY_SLOT,
    readsPictures: (ref) => !WORDS_ONLY.has(ref.id),
    ...(options.onThisComputer ? { onThisComputer: options.onThisComputer } : {}),
    modelName: (ref) => NAMES[ref.id] ?? ref.id,
    piSeat: async (spec: SessionSpec) => {
      const opened = fakeSession(spec.model);
      sessions.push(opened);
      return opened;
    },
  });
  if (options.firstmate) f.settings.setFirstmateModel(options.firstmate);
  const pending = () => new InboxStore(f.db).pending(FIRSTMATE_RECIPIENT, Date.now());
  const waitingWords = () =>
    pending().map((row) =>
      row.facts?.kind === "captain-turn" ? row.facts.words : row.facts?.kind,
    );
  const card = (id: string) => f.cards().find((entry) => entry.id === id);
  return { ...f, sessions, pending, waitingWords, card };
}

describe("the first mate's automatic pick", () => {
  it("takes the model that reads pictures among models of the same slot", async () => {
    const t = install();
    await t.agent.converse("hello");
    expect(t.settings.getFirstmateModel()).toEqual(READER);
    expect(t.sessions[0]?.modelRef()).toEqual(READER);
  });

  it("keeps the slot first: a words-only model at high beats a picture reader at medium", async () => {
    const t = install({ slots: { [TEXT_ONLY.id]: ["high"], [READER.id]: ["medium"] } });
    await t.agent.converse("hello");
    expect(t.settings.getFirstmateModel()).toEqual(TEXT_ONLY);
  });
});

describe("a message with pictures for a first mate whose model reads words only", () => {
  it("is answered on a model that reads them, without the wait and its move card", async () => {
    const t = install({ firstmate: TEXT_ONLY });
    await t.agent.converse({ text: "what does this dialog say?", images: [pngImage] });
    await tick();

    const reader = t.sessions.at(-1) as FakeSession;
    expect(reader.modelRef()).toEqual(READER);
    expect(reader.promptImages[0]).toEqual([pngImage]);
    expect(t.waitingWords()).toEqual([]);
    expect(t.pending()).toEqual([]);
    expect(t.card(FIRSTMATE_PICTURES_CARD_ID)).toBeUndefined();
    expect(t.card(FIRSTMATE_FAILURE_CARD_ID)).toBeUndefined();
    expect(t.settings.getFirstmateModel()).toEqual(TEXT_ONLY);
  });

  it("answers on the cloud reader once the reader on this computer failed a picture turn", async () => {
    const t = install({
      available: [TEXT_ONLY, READER, LOCAL_READER],
      firstmate: TEXT_ONLY,
      onThisComputer: (ref) => ref.id === LOCAL_READER.id,
    });
    await t.agent.converse({ text: "what does this dialog say?", images: [pngImage] });
    await tick();
    const local = t.sessions.at(-1) as FakeSession;
    expect(local.modelRef()).toEqual(LOCAL_READER);

    local.emitTurnFailed("The model server on this computer did not answer.");
    local.rejectNextPrompt("The model server on this computer did not answer.");
    for (let settle = 0; settle < 4; settle += 1) await tick();

    await t.agent.converse({ text: "and this dialog?", images: [pngImage] });
    await tick();
    const cloud = t.sessions.at(-1) as FakeSession;
    expect(cloud.modelRef()).toEqual(READER);
    expect(cloud.promptImages[0]).toEqual([pngImage]);
    expect(t.settings.getFirstmateModel()).toEqual(TEXT_ONLY);
  });

  it("serves a words-only message on the captain's own model, never on the reader", async () => {
    const t = install({ firstmate: TEXT_ONLY });
    await t.agent.converse({ text: "what does this dialog say?", images: [pngImage] });
    await tick();
    const reader = t.sessions.at(-1) as FakeSession;
    reader.emitTurnEnd("It says Work Efficiently.");
    reader.resolveNextPrompt();
    await tick();

    await t.agent.converse("what is the crew doing?");
    await tick();

    const own = t.sessions.at(-1) as FakeSession;
    expect(own.modelRef()).toEqual(TEXT_ONLY);
    expect(own.prompts.at(-1)).toContain("what is the crew doing?");
    expect(own.promptImages.at(-1)).toBeUndefined();
    expect(t.card(FIRSTMATE_FAILURE_CARD_ID)).toBeUndefined();
  });

  it("waits rather than riding a running turn as a steer", async () => {
    const t = install({ firstmate: TEXT_ONLY });
    await t.agent.converse("what is the crew doing?");
    const seat = t.sessions[0] as FakeSession;
    expect(seat.isStreaming()).toBe(true);

    await t.agent.converse({ text: "and this dialog?", images: [pngImage] });
    await tick();
    expect(seat.steers).toEqual([]);
    expect(t.card(FIRSTMATE_PICTURES_CARD_ID)).toBeDefined();

    seat.emitTurnEnd("The crew is idle.");
    seat.resolveNextPrompt();
    await tick();
    expect(seat.prompts).toHaveLength(1);
    expect(seat.promptImages).toEqual([undefined]);
    expect(t.waitingWords()).toEqual(["and this dialog?"]);
  });

  it("routes pictures to a reader after the captain picks another words-only model in Settings", async () => {
    const t = install({ available: [TEXT_ONLY, OTHER_TEXT_ONLY, READER], firstmate: TEXT_ONLY });
    await t.agent.applyModelSetting(OTHER_TEXT_ONLY);
    await tick();

    await t.agent.converse({ text: "what does this dialog say?", images: [pngImage] });
    await tick();

    expect(t.settings.getFirstmateModel()).toEqual(OTHER_TEXT_ONLY);
    const reader = t.sessions.at(-1) as FakeSession;
    expect(reader.modelRef()).toEqual(READER);
    expect(reader.promptImages[0]).toEqual([pngImage]);
    expect(t.card(FIRSTMATE_PICTURES_CARD_ID)).toBeUndefined();
  });

  it("is answered with its pictures once the captain picks a model that reads them in Settings", async () => {
    const t = install({ firstmate: TEXT_ONLY });
    await t.agent.converse({ text: "what does this dialog say?", images: [pngImage] });
    await tick();

    await t.agent.applyModelSetting(READER);
    await tick();

    const reader = t.sessions.at(-1) as FakeSession;
    expect(reader.modelRef()).toEqual(READER);
    expect(reader.promptImages[0]).toEqual([pngImage]);
    expect(t.pending()).toEqual([]);
    expect(t.card(FIRSTMATE_PICTURES_CARD_ID)).toBeUndefined();
  });

  it("points to Settings when no model that can answer the first mate reads pictures", async () => {
    const t = install({ available: [TEXT_ONLY], firstmate: TEXT_ONLY });
    await t.agent.converse({ text: "what does this dialog say?", images: [pngImage] });
    await tick();

    const card = t.card(FIRSTMATE_PICTURES_CARD_ID);
    expect(card?.body).toContain(
      "None of your models that can answer your first mate reads pictures.",
    );
    expect(card?.actions.map((action) => [action.label, action.default, action.effect])).toEqual([
      ["Open settings", true, { kind: "open", target: "settings" }],
    ]);
    expect(t.sessions[0]?.prompts).toEqual([]);
    expect(t.pending()).toHaveLength(1);
  });

  it("is served at once when the model reads pictures", async () => {
    const t = install({ firstmate: READER });
    await t.agent.converse({ text: "what does this dialog say?", images: [pngImage] });

    const seat = t.sessions[0] as FakeSession;
    expect(seat.promptImages[0]).toEqual([pngImage]);
    expect(t.card(FIRSTMATE_PICTURES_CARD_ID)).toBeUndefined();
  });
});

describe("a message with pictures picks a model that reads them", () => {
  it("answers on this computer's reader and leaves the captain's model alone", async () => {
    const t = install({
      available: [TEXT_ONLY, READER, LOCAL_READER],
      firstmate: TEXT_ONLY,
      onThisComputer: (ref) => ref.id === LOCAL_READER.id,
    });
    await t.agent.converse({ text: "what does this dialog say?", images: [pngImage] });
    await tick();

    const reader = t.sessions.at(-1) as FakeSession;
    expect(reader.modelRef()).toEqual(LOCAL_READER);
    expect(reader.promptImages[0]).toEqual([pngImage]);
    expect(t.settings.getFirstmateModel()).toEqual(TEXT_ONLY);
    expect(t.card(FIRSTMATE_PICTURES_CARD_ID)).toBeUndefined();
    expect(t.card(FIRSTMATE_FAILURE_CARD_ID)).toBeUndefined();
  });

  it("answers on the cheap cloud reader when no program on this computer serves one", async () => {
    const t = install({
      available: [TEXT_ONLY, READER],
      firstmate: TEXT_ONLY,
      onThisComputer: () => false,
    });
    await t.agent.converse({ text: "what does this dialog say?", images: [pngImage] });
    await tick();

    const reader = t.sessions.at(-1) as FakeSession;
    expect(reader.modelRef()).toEqual(READER);
    expect(reader.promptImages[0]).toEqual([pngImage]);
    expect(t.settings.getFirstmateModel()).toEqual(TEXT_ONLY);
  });
});
