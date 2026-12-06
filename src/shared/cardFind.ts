import { foldForSearch } from "./searchText";

/**
 * Finding words in the shown card (⌘F; docs/keyboard.md, "Finding in the
 * shown card"): the one rule for what matches. The window walks its own
 * words and each card page hands out the words it shows; both are matched
 * here, so a page never receives what the person typed, only where the
 * matches are.
 */

/** A match's place in the words it was found in, as UTF-16 offsets: `start` up to, not including, `end`. */
export type FindSpan = { start: number; end: number };

/** Combining marks: what an accented letter leaves once it is taken apart (é is e and ´). */
const MARKS = /\p{M}/gu;

/** Every kind of space a page may draw reads as the space a keyboard types. */
const SPACES = /\s/u;

/**
 * Greek final sigma. A lone Σ lowercases to the medial σ, since choosing ς
 * needs the word around it, which a fold of one character never sees; so ς
 * reads as σ, one character for one, keeping `from` and `to` in step.
 */
const FINAL_SIGMA = /ς/gu;

/**
 * Text as find compares it, one character at a time: lowercase, Greek final
 * sigma included, without accents, with curly quotes and apostrophes read
 * as plain ones (as task search reads them, `foldForSearch`) and any space
 * as a plain space.
 * A run of spaces reads as one, as a page draws the spaces in its source
 * (INF-8431): readers hand out a text node's raw characters, not the words
 * drawn, so the run is folded here for every reader and for the typed words.
 * `from[i]` and `to[i]` give where the folded character `i` came from in
 * the original text, so a match maps back to the words as drawn; a folded
 * run's one space covers every space of it.
 */
export function foldForFind(text: string): { folded: string; from: number[]; to: number[] } {
  let folded = "";
  const from: number[] = [];
  const to: number[] = [];
  let at = 0;
  let inSpaces = false;
  for (const character of text) {
    const next = at + character.length;
    const space = SPACES.test(character);
    if (space && inSpaces) {
      to[to.length - 1] = next;
      at = next;
      continue;
    }
    inSpaces = space;
    const plain = space
      ? " "
      : foldForSearch(character.normalize("NFD").replace(MARKS, "")).replace(FINAL_SIGMA, "σ");
    for (let i = 0; i < plain.length; i++) {
      from.push(at);
      to.push(next);
    }
    folded += plain;
    at = next;
  }
  return { folded, from, to };
}

/**
 * Every place `words` appears in `text`, in order and never overlapping,
 * by the folding above. Words of nothing but spaces find nothing.
 */
export function findMatches(text: string, words: string): FindSpan[] {
  const wanted = foldForFind(words).folded;
  if (!wanted.trim()) return [];
  const { folded, from, to } = foldForFind(text);
  const spans: FindSpan[] = [];
  let at = folded.indexOf(wanted);
  while (at >= 0) {
    const end = at + wanted.length;
    spans.push({ start: from[at] ?? 0, end: to[end - 1] ?? text.length });
    at = folded.indexOf(wanted, end);
  }
  return spans;
}
