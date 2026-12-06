import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it } from "vitest";
import { pagerStageMove } from "../cards/stageMoves";
import { emptySlots, heldPagerIndex, revealSlot, selectSlots } from "../cards/stageSlots";
import { CardStack } from "../design/cards/CardStack";
import { lendCardStage } from "./cardStage";
import { commandRefusal } from "./commandRefusals";
import { shownEntry, stackOf } from "./stack";
import { useShellStore } from "./store";
import { card, resetShell } from "./storeTestKit";

const tide = "friday-tide-table";
const booking = "crane-booking";
const fees = "harbour-fees";
const chart = "check-harbour-chart";
const state = useShellStore.getState;

beforeEach(resetShell);
afterEach(resetShell);

function harbour() {
  state().applyCards(
    [
      { id: tide, title: "Tide table for Friday", read: true },
      { id: booking, title: "Crane booking moved", read: false },
      { id: fees, title: "Harbour fees paid", read: false },
    ].map(({ id, title, read }) =>
      card({
        id,
        title,
        status: "ready",
        lifecycleId: `${id}-life`,
        currentUpdateId: `${id}-first`,
        currentUpdateSeen: read,
      }),
    ),
  );
  state().focusCard(tide);
}

// INF-7928: New follows the held drawing and keeps its repeat order.
it("jumps to the pending unread booking before moving on to the fees", () => {
  harbour();
  state().nextCard();
  expect(shownEntry(state())?.id).toBe(booking);
  state().showNewCard(tide);
  expect(shownEntry(state())?.id).toBe(booking);
  state().showNewCard(tide);
  expect(shownEntry(state())?.id).toBe(fees);
});

// INF-8150: the pending destination is still other until it is visible.
it("admits the New shortcut with only the pending booking unread", () => {
  harbour();
  state().nextCard();
  useShellStore.setState({ unreadCardIds: [booking] });
  const restore = lendCardStage(() => ({
    shownId: booking,
    visibleId: tide,
    page: () => state().nextCard(),
    showNew: () => state().showNewCard(tide),
    close: () => {},
    maximized: false,
    toggleSize: () => {},
  }));
  try {
    expect(commandRefusal("cards.next-new", state(), { dialogOpen: false })).toBeNull();
  } finally {
    restore();
  }
});

// INF-8159: keep the last arrow's slide, but only for the destination it selected.
it("slides to the arrow destination and crossfades to the superseding task", () => {
  harbour();
  state().openRecord(chart);
  const shown = stackOf(state());
  const record = shownEntry(state());
  expect(record?.recordTaskId).toBe(chart);
  if (!record) throw new Error("The chart record did not open");
  const arrow = { to: fees, dir: 1 } as const;
  expect(pagerStageMove(tide, shown, fees, arrow, false)).toEqual({ kind: "page", dir: 1 });
  expect(pagerStageMove(tide, shown, record.id, arrow, false)).toEqual({ kind: "swap" });
});

// INF-7928 option 2: a task record previews at 40% just as a live note does.
it("renders the record's destination numeral dim until its held predecessor gives way", () => {
  harbour();
  state().openRecord(chart);
  const shown = stackOf(state());
  const record = shownEntry(state());
  const outgoingIndex = shown.findIndex((entry) => entry.id === tide);
  const outgoing = shown[outgoingIndex];
  if (!record || !outgoing) throw new Error("The chart record and tide note must both be stacked");
  const first = selectSlots(emptySlots<typeof outgoing>(), outgoing.id, null, undefined);
  const pending = selectSlots(first, record.id, null, outgoing, true);
  const shownKey = pending.shown?.key;
  if (!shownKey) throw new Error("The chart record did not mount");
  const draw = (revealed: boolean) =>
    renderToStaticMarkup(
      <CardStack
        index={state().cardIndex}
        count={shown.length}
        pendingPage={heldPagerIndex(revealed, outgoingIndex) !== null}
      />,
    ).match(/<span data-pager-number=""[^>]*>/)?.[0];
  expect(draw(pending.revealed)).toBe('<span data-pager-number="" style="opacity:0.4">');
  expect(draw(revealSlot(pending, shownKey).revealed)).toBe('<span data-pager-number="">');
});
