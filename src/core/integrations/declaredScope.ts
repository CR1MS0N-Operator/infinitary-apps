import type { IntegrationAnswer } from "./binding";
import type { IntegrationRow } from "./connectionNames";
import type { WantedConnections } from "./serviceTypes";

/**
 * Which connections one task's crewmate may reach (INA2-12's plan, the
 * captain's answer "Hidden - an unselected connection is not listed and
 * every call of it is refused"): the names its capabilities declared, or
 * every one for a task recorded before capabilities, which reaches them all
 * as it did.
 *
 * The declaration is read at each call, never kept from the session's open,
 * so a correction reaches a task whose conversation is already running. The
 * words a refused call gets live here too, since both of a task's doors - its
 * shell command and a reader's typed pair - refuse in the same sentence.
 */

/** A row test that keeps only the connections a task declared, or undefined for every one. */
export type DeclaredScope = ((row: IntegrationRow) => boolean) | undefined;

/** How a row reads as a name: its id, and the name the person sees it under. */
export type RowName = {
  nameKey: (name: string) => string;
  rowName: (row: IntegrationRow) => string;
};

/** The scope a declaration names, compared case-insensitively by name and by id. */
export function declaredScope(
  wanted: WantedConnections | undefined,
  names: RowName,
): DeclaredScope {
  if (wanted === undefined) return undefined;
  const declared = typeof wanted === "function" ? wanted() : wanted;
  if (declared === undefined) return undefined;
  const keys = new Set(declared.map((name) => names.nameKey(name.trim())));
  return (row) =>
    keys.has(names.nameKey(row.connection.id)) || keys.has(names.nameKey(names.rowName(row)));
}

/**
 * The refusal a task gets for a connection its declaration did not name, or
 * undefined when that connection is open to it (or to every task). The app's
 * own event sources are always there, with nothing to connect, so they are
 * never a connection a task declared.
 */
export function undeclaredRefusal(
  scope: DeclaredScope,
  name: string,
  find: (name: string) => IntegrationRow | IntegrationAnswer,
  isAppEvent: (name: string) => boolean,
): IntegrationAnswer | undefined {
  if (!scope || isAppEvent(name)) return undefined;
  const row = find(name);
  if (!("connection" in row) || scope(row)) return undefined;
  // i18n-exempt: served to the crewmate's model, never shown to a person.
  return {
    text: `Refused: ${name} is no connection this task declared, so it is not open to it. Report what you need and why, and the first mate adds it; nothing was reached.`,
    refused: "refused",
  };
}
