import { type Card, firstmateOwnCard, onStage } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { changesOff, changesOffWords, isView } from "../devices/viewWords";
import { commandMatches } from "./commandRows";
import { shownEntry, visibleCards } from "./stack";
import type { ShellState } from "./store";

export type CardSearchState = Pick<
  ShellState,
  "cards" | "heldBackCardIds" | "unreadCardIds" | "cardIndex" | "records" | "thisMac"
>;

export type CardSearchRow = {
  cardId: string;
  label: string;
  context: string;
  refusal: string | null;
};

type State = "shown" | "new" | "aside" | "held";

export function searchableCard(card: Card): boolean {
  return !card.ended && (card.minimized === true || onStage(card));
}

export function cardSearchRefusal(card: Card, mac: ShellState["thisMac"]): string | null {
  return card.minimized && isView(mac) && changesOff(mac) ? changesOffWords(mac) : null;
}

export function cardSearchRows(
  shell: CardSearchState,
  query: string,
  facts: (card: Card) => { project?: string; key?: string },
): CardSearchRow[] {
  const { cards, heldBackCardIds, unreadCardIds, thisMac } = shell;
  const shown = shownEntry(shell)?.id;
  const held = new Set(heldBackCardIds);
  const unread = new Set(unreadCardIds);
  const onStack = visibleCards(cards, heldBackCardIds).filter(searchableCard);
  const aside = cards
    .filter((card) => card.minimized && searchableCard(card))
    .sort((a, b) => b.createdAt - a.createdAt);
  const other = cards.filter(
    (card) => held.has(card.id) && !card.minimized && searchableCard(card),
  );
  const states: Record<State, string> = {
    shown: m.shellCardSearchShown(),
    new: m.shellCardSearchNew(),
    aside: m.shellCardSearchAside(),
    held: m.shellCardSearchHeld(),
  };
  const rows = (group: readonly Card[], stateOf: (card: Card) => State): CardSearchRow[] =>
    group.flatMap((card) => {
      const { project, key } = facts(card);
      const author =
        card.author === "firstmate"
          ? m.crewmateFirstmate()
          : card.author === "crewmate"
            ? m.shellConversationCrewmate()
            : "";
      const place = firstmateOwnCard(card) ? author : project;
      if (!commandMatches(card.title, query, [project ?? "", key ?? "", author])) return [];
      const state = stateOf(card);
      return [
        {
          cardId: card.id,
          label: card.title,
          context: [place, key, states[state]].filter(Boolean).join(" · "),
          refusal: cardSearchRefusal(card, thisMac),
        },
      ];
    });
  return [
    ...rows(onStack, (card) => (card.id !== shown && unread.has(card.id) ? "new" : "shown")),
    ...rows(aside, () => "aside"),
    ...rows(other, () => "held"),
  ];
}
