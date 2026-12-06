/**
 * The asks for Usage's Wrapped view (docs/usage.md, "Wrapped"): Open Wrapped
 * in command search, the top bar's December door and a card's Open Wrapped.
 * An ask does not wait for the usage summary: a Usage tab that mounts takes
 * a waiting ask, and one already open hears it at once.
 */
let waiting = false;
/** Whether the open view came from the top bar's door, so leaving it goes back there. */
let fromDoor = false;
const listeners = new Set<() => void>();

/**
 * Asks Usage to show Wrapped: now, when the tab is open, else as it opens.
 * Every door asks here, Usage's own button included, so a view left another
 * way, such as Settings' Back, owes the top bar's door nothing afterwards.
 */
export function askWrapped(from: "door" | "elsewhere" = "elsewhere"): void {
  fromDoor = from === "door";
  if (listeners.size === 0) {
    waiting = true;
    return;
  }
  for (const listener of listeners) listener();
}

/** Whether an ask waited for the tab to open, which it consumes. */
export function takeWrappedAsk(): boolean {
  const was = waiting;
  waiting = false;
  return was;
}

/**
 * Whether the view leaving now was opened from the top bar's door, which it
 * consumes: Escape then leaves Settings and puts focus back on the door.
 */
export function takeDoorReturn(): boolean {
  const was = fromDoor;
  fromDoor = false;
  return was;
}

/** Hears each later ask while the tab is open. */
export function onWrappedAsk(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
