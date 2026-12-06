import { parseDocument } from "htmlparser2";
import { type DomNode, ELEMENT_TYPES, NON_COPY, textOf } from "./cardHeadings";
import { hasHook } from "./codeNames";

/**
 * A card body's questions as the frame bridge groups them, read through
 * htmlparser2: the card check (`src/core/pi/cardLint.ts`) refuses a
 * skippable question with no marked option from them, and Usage's Wrapped
 * reads which questions proposed an option from them (`proposedQuestions`).
 */

export type ControlNode = DomNode & {
  attribs?: Record<string, string>;
  startIndex?: number | null;
  endIndex?: number | null;
  parent?: ControlNode | null;
};

/** An option's value as the frame reads it: its value attribute, else its own words. */
export function optionValue(option: ControlNode): string {
  return option.attribs?.value ?? textOf(option).replace(/\s+/g, " ").trim();
}

export function selectOptions(select: ControlNode): { option: ControlNode; disabled: boolean }[] {
  const all: { option: ControlNode; disabled: boolean }[] = [];
  const collect = (nodes: DomNode[], groupDisabled: boolean): void => {
    for (const node of nodes as ControlNode[]) {
      if (!ELEMENT_TYPES.has(node.type)) continue;
      const name = node.name?.toLowerCase();
      const disabled = groupDisabled || node.attribs?.disabled !== undefined;
      if (name === "option") all.push({ option: node, disabled });
      else if (name === "optgroup") collect(node.children ?? [], disabled);
    }
  };
  collect(select.children ?? [], false);
  return all;
}

/** What a select opens on: the marked options, else the first enabled option
 * a single-row dropdown picks by itself; and whether it can open empty. */
export function openingOptions(select: ControlNode): {
  options: ControlNode[];
  written: boolean;
  needsChoose: boolean;
} {
  const all = selectOptions(select);
  const attrs = select.attribs ?? {};
  const single = attrs.multiple === undefined && Number(attrs.size ?? 1) <= 1;
  const first = all[0];
  const needsChoose = single && !(first && !first.disabled && optionValue(first.option) === "");
  const marked = all.filter(({ option }) => option.attribs?.selected !== undefined);
  if (marked.length > 0) {
    return { options: marked.map(({ option }) => option), written: true, needsChoose };
  }
  const enabled = all.find(({ disabled }) => !disabled);
  return { options: single && enabled ? [enabled.option] : [], written: false, needsChoose };
}

/**
 * One question by name: `offered` when it has an option to pick, `required`
 * when any control is, `marked` when an option carries
 * `data-inf-recommended`, `picked` when it arrives with an option chosen (a
 * radio or checkbox written `checked`, or a select opening on a value), and
 * `answered` when it sends an answer unpicked (`picked`, or a checkbox
 * group, which sends what is ticked). `at` is the offset of its first
 * control's start tag in the body. A disabled control is no question.
 */
export type CardQuestion = {
  at: number;
  offered: boolean;
  required: boolean;
  marked: boolean;
  picked: boolean;
  answered: boolean;
};

export function cardQuestions(body: string): Map<string, CardQuestion> {
  const document = parseDocument(body, { decodeEntities: true, withStartIndices: true });
  const questions = new Map<string, CardQuestion>();
  const question = (name: string, at: number): CardQuestion => {
    const known = questions.get(name);
    if (known) return known;
    const fresh = {
      at,
      offered: false,
      required: false,
      marked: false,
      picked: false,
      answered: false,
    };
    questions.set(name, fresh);
    return fresh;
  };
  const walk = (nodes: DomNode[]): void => {
    for (const node of nodes as ControlNode[]) {
      if (!ELEMENT_TYPES.has(node.type)) continue;
      const tag = node.name?.toLowerCase() ?? "";
      if (NON_COPY.has(tag)) continue;
      const attrs = node.attribs ?? {};
      const name = attrs.name;
      if (tag === "input" && name && attrs.disabled === undefined) {
        const type = (attrs.type ?? "text").toLowerCase();
        if (type !== "radio" && type !== "checkbox") continue;
        const entry = question(name, node.startIndex ?? -1);
        if (attrs.required !== undefined) entry.required = true;
        if (hasHook(attrs, "recommended")) entry.marked = true;
        if (type === "checkbox") entry.answered = true;
        else if (!hasHook(attrs, "write-in") && (attrs.value ?? "on") !== "") entry.offered = true;
        if (attrs.checked !== undefined) {
          entry.picked = true;
          entry.answered = true;
        }
        continue;
      }
      if (tag === "select" && name && attrs.disabled === undefined) {
        const entry = question(name, node.startIndex ?? -1);
        if (attrs.required !== undefined) entry.required = true;
        for (const { option } of selectOptions(node)) {
          if (hasHook(option.attribs, "recommended")) entry.marked = true;
          if (!hasHook(option.attribs, "write-in") && optionValue(option) !== "")
            entry.offered = true;
        }
        if (openingOptions(node).options.some((option) => optionValue(option) !== "")) {
          entry.picked = true;
          entry.answered = true;
        }
        continue;
      }
      if (tag === "fieldset" && attrs.disabled !== undefined) continue;
      walk(node.children ?? []);
    }
  };
  walk(document.children as unknown as DomNode[]);
  return questions;
}

/** The questions in a body that proposed an option: one marked recommended, or one arriving picked. */
export function proposedQuestions(body: string): Set<string> {
  return new Set(
    [...cardQuestions(body)]
      .filter(([, question]) => question.marked || question.picked)
      .map(([name]) => name),
  );
}
