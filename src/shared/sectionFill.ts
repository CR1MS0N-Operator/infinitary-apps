/**
 * The logic-less fill a runbook's card section templates use (docs/runbooks.md,
 * "Card sections"). A template is text with tags:
 *
 * - `{{name}}` draws a value through the caller's escape; dotted names reach
 *   into objects, `.length` counts a list or a string, and `{{.}}` is the
 *   current list item;
 * - `{{#name}}…{{/name}}` repeats for each item of a list, or shows once for a
 *   present value, which becomes the context when it is an object;
 *   `{{^name}}…{{/name}}` shows for an absent or empty one;
 * - `{{#name=literal}}…{{/name=literal}}` and `{{^name=literal}}…` compare a
 *   value's plain text with a literal;
 * - `{{>partial}}` draws a shared file of the same runbook.
 *
 * No code runs: a template is parsed when its runbook is read, and any other
 * tag makes the runbook invalid with the reason. Values are escaped for the
 * output they land in, so a value never becomes markup.
 */

type Node =
  | { kind: "text"; text: string }
  | { kind: "value"; name: string }
  | { kind: "partial"; name: string }
  | { kind: "section"; name: string; inverted: boolean; literal?: string; body: Node[] };

export type SectionTemplate = { readonly nodes: readonly Node[] };

const NAME = /^(?:\.|[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)$/;
const PARTIAL = /^[A-Za-z0-9_-]+$/;
const TAG = /\{\{([\s\S]*?)\}\}/g;

/** A template's tags parsed and balanced, or an error naming the first tag it cannot read. */
export function parseSectionTemplate(text: string): SectionTemplate {
  const root: Node[] = [];
  const open: { node: Extract<Node, { kind: "section" }>; close: string }[] = [];
  const into = () => open.at(-1)?.node.body ?? root;
  let at = 0;
  TAG.lastIndex = 0;
  for (let match = TAG.exec(text); match; match = TAG.exec(text)) {
    const before = text.slice(at, match.index);
    if (before.includes("{{")) throw new Error(`An unclosed tag starts at "${clip(before)}".`);
    if (before) into().push({ kind: "text", text: before });
    at = match.index + match[0].length;
    const inside = (match[1] ?? "").trim();
    const sigil = inside.charAt(0);
    if (sigil === ">") {
      const name = inside.slice(1).trim();
      if (!PARTIAL.test(name)) throw new Error(`{{${inside}}} names no partial file.`);
      into().push({ kind: "partial", name });
      continue;
    }
    if (sigil === "#" || sigil === "^" || sigil === "/") {
      const rest = inside.slice(1).trim();
      const equals = rest.indexOf("=");
      const name = equals < 0 ? rest : rest.slice(0, equals);
      if (!NAME.test(name)) throw new Error(`{{${inside}}} is not a tag this fill reads.`);
      if (sigil === "/") {
        const top = open.pop();
        if (!top || top.close !== rest)
          throw new Error(
            `{{${inside}}} closes nothing open${top ? `; {{/${top.close}}} is` : ""}.`,
          );
        continue;
      }
      const node: Extract<Node, { kind: "section" }> = {
        kind: "section",
        name,
        inverted: sigil === "^",
        ...(equals < 0 ? {} : { literal: rest.slice(equals + 1) }),
        body: [],
      };
      into().push(node);
      open.push({ node, close: rest });
      continue;
    }
    if (!NAME.test(inside)) throw new Error(`{{${inside}}} is not a tag this fill reads.`);
    into().push({ kind: "value", name: inside });
  }
  const after = text.slice(at);
  if (after.includes("{{")) throw new Error(`An unclosed tag starts at "${clip(after)}".`);
  if (after) into().push({ kind: "text", text: after });
  const left = open.at(-1);
  if (left) throw new Error(`{{#${left.close}}} is never closed.`);
  return { nodes: root };
}

function clip(text: string): string {
  const from = text.indexOf("{{");
  return text.slice(from, from + 40);
}

/** The partials a template draws, directly. */
export function templatePartials(template: SectionTemplate): string[] {
  const found = new Set<string>();
  const walk = (nodes: readonly Node[]) => {
    for (const node of nodes) {
      if (node.kind === "partial") found.add(node.name);
      if (node.kind === "section") walk(node.body);
    }
  };
  walk(template.nodes);
  return [...found];
}

/**
 * Partials that never draw themselves, directly or through another; an
 * error names a missing partial or the first loop.
 */
export function checkPartials(
  templates: readonly SectionTemplate[],
  partials: ReadonlyMap<string, SectionTemplate>,
): void {
  const done = new Set<string>();
  const visit = (name: string, path: string[]) => {
    if (path.includes(name)) throw new Error(`The partial ${name} draws itself.`);
    if (done.has(name)) return;
    const partial = partials.get(name);
    if (!partial) throw new Error(`{{>${name}}} names no partial file.`);
    for (const next of templatePartials(partial)) visit(next, [...path, name]);
    done.add(name);
  };
  for (const template of templates) for (const name of templatePartials(template)) visit(name, []);
}

function lookup(stack: readonly unknown[], name: string): unknown {
  if (name === ".") return stack.at(-1);
  const [head = "", ...rest] = name.split(".");
  for (let index = stack.length - 1; index >= 0; index--) {
    const frame = stack[index];
    if (frame === null || typeof frame !== "object" || !Object.hasOwn(frame, head)) continue;
    let value: unknown = (frame as Record<string, unknown>)[head];
    for (const key of rest) {
      if (key === "length" && (Array.isArray(value) || typeof value === "string"))
        value = value.length;
      else if (value !== null && typeof value === "object" && Object.hasOwn(value, key))
        value = (value as Record<string, unknown>)[key];
      else value = undefined;
    }
    return value;
  }
  return undefined;
}

/** A value as its plain words: a whole number grouped as English writes it, since a saved story keeps English (docs/i18n.md). */
function shown(value: unknown): string {
  if (typeof value === "number")
    return Number.isInteger(value)
      ? String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",")
      : String(value);
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return String(value);
  return "";
}

function plain(value: unknown): string | undefined {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    return String(value);
  return undefined;
}

function present(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  return value !== undefined && value !== null && value !== false && value !== "";
}

/**
 * A template filled with `data`. Every value passes through `escapeText`, the
 * template's own text never does: the runbook's author wrote it for this
 * output.
 */
export function fillSectionTemplate(
  template: SectionTemplate,
  data: unknown,
  escapeText: (text: string) => string,
  partials: ReadonlyMap<string, SectionTemplate> = new Map(),
): string {
  const draw = (nodes: readonly Node[], stack: readonly unknown[]): string =>
    nodes
      .map((node) => {
        switch (node.kind) {
          case "text":
            return node.text;
          case "value":
            return escapeText(shown(lookup(stack, node.name)));
          case "partial": {
            const partial = partials.get(node.name);
            if (!partial) throw new Error(`{{>${node.name}}} names no partial file.`);
            return draw(partial.nodes, stack);
          }
          case "section": {
            const value = lookup(stack, node.name);
            if (node.literal !== undefined) {
              const same = plain(value) === node.literal;
              return same !== node.inverted ? draw(node.body, stack) : "";
            }
            if (node.inverted) return present(value) ? "" : draw(node.body, stack);
            if (!present(value)) return "";
            if (Array.isArray(value))
              return value.map((item) => draw(node.body, [...stack, item])).join("");
            return draw(node.body, typeof value === "object" ? [...stack, value] : stack);
          }
        }
        return "";
      })
      .join("");
  return draw(template.nodes, [data]);
}
