import { describe, expect, it } from "vitest";
import { ACTIONS } from "./actions";
import type { OwnStyle } from "./ambientOwn";
import { NO_OWN_LIST, type OwnList } from "./ownList";
import type { Appearance } from "./preferences";

// INF-5541's approved plan: the first mate saves the music a person
// describes as their own style; saving under the same name changes that
// style; a faulty style is refused in words with nothing saved. INF-9312's
// approved plan, part 2: the styles are one list every computer's window
// shows, and saving one plays nothing until the music line picks it at a window.

const own = ACTIONS["ambient-own-style"];
const music = ACTIONS["ambient-music"];
const save = (value: Record<string, unknown>, list: OwnList) =>
  own.toRequest(value, list, (path) => path)[0] as OwnList;
const play = (value: Record<string, unknown>, look: Appearance) =>
  music.toRequest(value, look, (path) => path)[0] as Appearance;

/** "Like Cold sleep, but warmer": the shortest style the plan's first mate wrote. */
const warm: OwnStyle = {
  name: "Warm sleep",
  words: "Like Cold sleep, but warmer and a little faster, in a major key, with no heartbeat",
  like: "cold-sleep",
  bpm: 60,
  key: "G",
  scale: "lydian",
  mix: { kick: -60 },
};
const start: Appearance = { theme: "dark", ambientMusic: false, ambientStyle: "harbor-dawn" };

describe("the first mate's own ambient styles", () => {
  it("saves a described style to the list without playing it, and the music line can choose it", () => {
    const list = save({ save: warm }, NO_OWN_LIST);
    expect(list).toEqual({ styles: [{ ...warm, id: "own-warm-sleep" }], themes: [] });
    expect(own.readValue({ ...NO_OWN_LIST, ...list })).toEqual({
      saved: [{ id: "own-warm-sleep", name: "Warm sleep" }],
    });
    const look = { ...start, ambientOwnStyles: list.styles };
    expect(play({ on: true, style: "own-warm-sleep" }, look)).toMatchObject({
      ambientStyle: "own-warm-sleep",
      ambientMusic: true,
    });
    expect(() => play({ on: true, style: "own-nothing" }, look)).toThrow(
      /No style own-nothing\. Styles: .*own-warm-sleep/,
    );
  });

  it("changes the same style when saved under its name", () => {
    const first = { ...NO_OWN_LIST, ...save({ save: warm }, NO_OWN_LIST) };
    const slower = save({ save: { ...warm, bpm: 52 } }, first);
    expect(slower.styles).toEqual([{ ...warm, bpm: 52, id: "own-warm-sleep" }]);
  });

  it("refuses a faulty style with its fault in words, and saves nothing", () => {
    expect(() => save({ save: { ...warm, like: undefined } }, NO_OWN_LIST)).toThrow(
      /^The style was not saved, and nothing changed\. beats is missing/,
    );
  });

  it("removes a style by its name from the list", () => {
    const saved = { ...NO_OWN_LIST, ...save({ save: warm }, NO_OWN_LIST) };
    const removed = { ...NO_OWN_LIST, ...save({ remove: "warm sleep" }, saved) };
    expect(removed.styles).toEqual([]);
    expect(() => save({ remove: "Warm sleep" }, removed)).toThrow(
      "No own style Warm sleep. Saved: none.",
    );
  });
});
