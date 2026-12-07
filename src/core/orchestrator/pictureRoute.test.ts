import type { Slot } from "@shared/quota";
import { describe, expect, it } from "vitest";
import { type PictureRouteRef, pictureRoute } from "./pictureRoute";

/**
 * The captain's ask: "setup the local model for any vision calls and it can
 * fallback to a cheap cloud vision model if needed". A picture message goes
 * to the reader this computer serves, then to the cheapest cloud reader;
 * words alone never come here at all.
 */

const LOCAL_VISION = { provider: "fm-local-fleet", id: "lfm3-vl-2b" };
const CHEAP_CLOUD = { provider: "fm-cloud", id: "gemini-3.5-flash" };
const PRICIER_CLOUD = { provider: "fm-cloud", id: "claude-fable-5" };
const WORDS_ONLY = { provider: "fm-custom", id: "deepseek-v4.1-flash" };

const SLOTS: Record<string, Slot[]> = {
  [LOCAL_VISION.id]: ["medium"],
  [CHEAP_CLOUD.id]: ["low"],
  [PRICIER_CLOUD.id]: ["high"],
  [WORDS_ONLY.id]: ["medium"],
};

function route(
  input: {
    candidates?: PictureRouteRef[];
    current?: PictureRouteRef;
    here?: string[];
    slots?: Record<string, Slot[]>;
    localFailed?: boolean;
  } = {},
) {
  const candidates = input.candidates ?? [CHEAP_CLOUD, LOCAL_VISION, PRICIER_CLOUD];
  const here = new Set(input.here ?? [LOCAL_VISION.id]);
  const slots = input.slots ?? SLOTS;
  return pictureRoute({
    candidates,
    ...(input.current ? { current: input.current } : {}),
    readsPictures: (ref) => ref.id !== WORDS_ONLY.id,
    onThisComputer: (ref) => here.has(ref.id),
    slotsOf: (ref) => slots[ref.id] ?? [],
    ...(input.localFailed ? { localFailed: true } : {}),
  });
}

describe("a picture turn's route", () => {
  it("goes to the vision model this computer serves, ahead of a cheaper cloud one", () => {
    // The captain's own setup: LFM3-VL on the local fleet, placed above the
    // cheapest cloud reader in the slot record.
    expect(route()).toEqual({ reader: LOCAL_VISION });
  });

  it("takes the cheapest cloud reader when this computer serves no reader", () => {
    expect(route({ here: [] })).toEqual({ reader: CHEAP_CLOUD });
  });

  it("takes the cheapest cloud reader once the local one has failed a picture turn", () => {
    expect(route({ localFailed: true })).toEqual({ reader: CHEAP_CLOUD });
  });

  it("tries this computer's reader again when it is the only reader there is", () => {
    expect(route({ candidates: [LOCAL_VISION], localFailed: true })).toEqual({
      reader: LOCAL_VISION,
    });
  });

  it("reads on the model already on the seat, so a picture moves nothing", () => {
    expect(route({ current: CHEAP_CLOUD })).toEqual({ reader: CHEAP_CLOUD });
  });

  it("moves a first mate that reads words only onto a reader", () => {
    const chosen = route({ current: WORDS_ONLY, here: [] });
    expect(chosen?.reader).toEqual(CHEAP_CLOUD);
  });

  it("answers nothing when no model that can answer the first mate reads pictures", () => {
    expect(route({ candidates: [WORDS_ONLY], current: WORDS_ONLY })).toBeUndefined();
  });
});
