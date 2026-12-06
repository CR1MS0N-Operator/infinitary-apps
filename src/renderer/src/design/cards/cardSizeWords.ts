import { CARD_LEAVE } from "@shared/cardLeave";
import * as m from "@shared/i18n/messages.generated";
/**
 * The words the card's size control reads in each state, its accessible name
 * (`CardSize.tsx`), as the tests find the control in English; the control
 * itself calls the messages when it draws, so it follows a language change.
 */
export const MAXIMIZE_LABEL = m.uiCardMaximize();
export const RESTORE_LABEL = m.uiCardRestore();

/** The magnifying glass just before the size control (`CardFind.tsx`): Find in this card. */
export const FIND_LABEL = m.uiCardFind();

/**
 * The independent neutral minus that puts a decision card aside (INF-770,
 * revised INF-9684): its name, and the words a decision with Decline shows
 * on rest ("still waits on you; Decline ends it").
 */
export const PUT_ASIDE_LABEL = CARD_LEAVE.decision.label;
export const PUT_ASIDE_REST = CARD_LEAVE.decision.restWords;

/** The same minus with ⌥ held: Put every card aside (INF-4002). */
export const PUT_EVERY_CARD_ASIDE_LABEL = m.uiCardPutEveryCardAside();
