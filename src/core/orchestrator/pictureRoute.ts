import type { Slot } from "@shared/quota";

/**
 * Where a picture-bearing first-mate turn goes (docs/inbox.md, "Pictures
 * ride the row by reference"). A model this computer serves reads the
 * pictures first, so they need not leave it; when this computer serves none,
 * or the one it served them with failed, the cheapest cloud reader that can
 * answer the first mate takes the turn. Word-only turns never come here: they
 * stay on the model the captain's own pick put the seat on.
 */
export type PictureRouteRef = { provider: string; id: string };

/** What a reader costs the captain, cheapest first: the slots they placed it in. */
const CHEAPEST_FIRST: ReadonlyArray<Slot> = ["low", "medium", "high", "premium"];

export type PictureRouteInput = {
  /** Every model that can answer the first mate. */
  candidates: readonly PictureRouteRef[];
  /** The model the seat is on now. */
  current?: PictureRouteRef;
  /** The model's own def says it reads words only; unknown counts as reading, as routing does. */
  readsPictures?: (ref: PictureRouteRef) => boolean | undefined;
  /** The model is served by a program on this computer, so its requests never leave it. */
  onThisComputer?: (ref: PictureRouteRef) => boolean;
  /** The slots the captain placed a model in; none means they turned it off. */
  slotsOf: (ref: PictureRouteRef) => readonly Slot[];
  /** A reader on this computer already failed a picture turn. */
  localFailed?: boolean;
};

export type PictureRoute = {
  reader: PictureRouteRef;
};

export function pictureRoute(input: PictureRouteInput): PictureRoute | undefined {
  const reads = (ref: PictureRouteRef) => input.readsPictures?.(ref) !== false;
  const here = (ref: PictureRouteRef) => input.onThisComputer?.(ref) === true;
  // A model already on the seat that reads pictures keeps the turn: a picture
  // never moves a first mate that can answer it, and every move re-opens the
  // rolling session.
  if (input.current && reads(input.current)) return { reader: input.current };
  const readers = input.candidates.filter(reads);
  const cheapestFirst = (a: PictureRouteRef, b: PictureRouteRef): number =>
    rankOf(input, a) - rankOf(input, b) || keyOf(a).localeCompare(keyOf(b));
  // A reader that already failed this turn is no reader: the fallback is the
  // one that gets its try. A computer with no other reader tries its own
  // again rather than leaving the captain's picture waiting.
  const local = input.localFailed ? [] : readers.filter(here).sort(cheapestFirst);
  const cloud = readers.filter((ref) => !here(ref)).sort(cheapestFirst);
  const reader = local[0] ?? cloud[0] ?? readers.slice().sort(cheapestFirst)[0];
  if (!reader) return undefined;
  return { reader };
}

/**
 * Whether a connection's address is on this computer, so what it answers never
 * leaves it: the loopback names and the whole 127/8 block.
 */
export function onThisComputerAddress(baseUrl: string): boolean {
  let host: string;
  try {
    host = new URL(baseUrl).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return false;
  }
  return host === "localhost" || host === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/** The cheapest slot a model sits in; a model in no slot sorts after every placed one. */
function rankOf(input: PictureRouteInput, ref: PictureRouteRef): number {
  const ranks = input.slotsOf(ref).map((slot) => CHEAPEST_FIRST.indexOf(slot));
  return ranks.length === 0 ? CHEAPEST_FIRST.length : Math.min(...ranks);
}

const keyOf = (ref: PictureRouteRef): string => `${ref.provider}/${ref.id}`;
