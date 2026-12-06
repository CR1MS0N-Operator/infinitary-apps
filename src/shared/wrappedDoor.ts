/**
 * The top bar's Wrapped door (docs/usage.md, "The December door"; INF-9541's
 * approved plan, part 1, with the captain's answer "In December only"). Pure,
 * so the window and its tests read the same rule.
 *
 * Days are local calendar days, as Usage's are: December runs from local
 * December 1 00:00 to the end of December 31, because Wrapped's "This year"
 * starts over on January 1.
 */

/** What the top bar shows: the labelled pill, the quiet icon, or nothing. */
export type WrappedDoor = "label" | "icon" | null;

/** The local calendar day of `at`, as YYYY-MM-DD: what `usageWrappedOpened` keeps. */
export function wrappedDay(at: number): string {
  const day = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

/**
 * The door at `at`: none outside local December or before the first
 * finished task; the labelled pill until Wrapped opened in this December,
 * by any door; the icon for the rest of the month after that.
 */
export function wrappedDoor(
  at: number,
  finishedEver: number,
  openedOn: string | null | undefined,
): WrappedDoor {
  const now = new Date(at);
  if (now.getMonth() !== 11 || finishedEver <= 0) return null;
  return openedOn?.startsWith(`${now.getFullYear()}-12-`) ? "icon" : "label";
}

/** When the door may next change on its own: the next local midnight after `at`. */
export function nextWrappedDay(at: number): number {
  const day = new Date(at);
  day.setHours(24, 0, 0, 0);
  return day.getTime();
}
