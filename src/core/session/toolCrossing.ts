import type { InvokeRequest } from "@shared/ipc";
import {
  toolTextSchema,
  WORK_TOOL_REQUESTS,
  type WorkTool,
  type WorkToolChannel,
} from "@shared/workTools";
import type { z } from "zod";
import type {
  CrewmateToolDelegate,
  DeclaredAction,
  DeclaredCardInput,
  KnowledgeBinding,
} from "./tools";

/**
 * A crewmate tool's crossing between a computer that runs work and its home,
 * read off its one declaration (`WORK_TOOL_REQUESTS`, src/shared/workTools.ts;
 * docs/helper.md, "A crewmate tool there"). The computer's forwarders
 * (src/core/helper/toolCallbacks.ts), the home's answers
 * (src/core/placed/placedCallbacks.ts), the home's limit on each request
 * (`CrewToolHooks.limited`) and the tools a conversation there serves are
 * all derived here, so a tool is declared once for both sides.
 */

/** Each tool a computer that runs work serves by asking its home, with the requests it asks. */
export const APP_TOOL_REQUESTS = (() => {
  const requests: Partial<Record<WorkTool, WorkToolChannel[]>> = {};
  for (const [channel, { tool }] of toolEntries())
    requests[tool] = [...(requests[tool] ?? []), channel];
  return requests as Readonly<Record<WorkTool, readonly WorkToolChannel[]>>;
})();

/** Whether a work request is one of a crewmate tool's own. */
export function isToolChannel(channel: string): channel is WorkToolChannel {
  return Object.hasOwn(WORK_TOOL_REQUESTS, channel);
}

function toolEntries() {
  return Object.entries(WORK_TOOL_REQUESTS) as [
    WorkToolChannel,
    (typeof WORK_TOOL_REQUESTS)[WorkToolChannel],
  ][];
}

/** How many arguments a request's callback takes before its cancellation. */
function arity(channel: WorkToolChannel): number {
  const { carries } = WORK_TOOL_REQUESTS[channel];
  return carries === "fields" ? 1 : carries.length;
}

/**
 * A callback's arguments as its request's fields. An argument left out is
 * no field at all, never one set to undefined.
 */
export function fieldsOf(channel: WorkToolChannel, args: readonly unknown[]): object {
  const { carries } = WORK_TOOL_REQUESTS[channel];
  if (carries === "fields") return { ...(args[0] as object) };
  return Object.fromEntries(
    carries.flatMap((field, index) => (args[index] === undefined ? [] : [[field, args[index]]])),
  );
}

/** The callback's arguments a request carries: its fields in order, or its own fields as one object. */
export function argumentsOf(channel: WorkToolChannel, request: Record<string, unknown>): unknown[] {
  const { carries } = WORK_TOOL_REQUESTS[channel];
  if (carries !== "fields") return carries.map((field) => request[field]);
  const { task: _task, callId: _callId, ...fields } = request;
  return [fields];
}

/** Whether a request answers in words: its callback's text is the answer's `text`. */
export function answersInWords(channel: WorkToolChannel): boolean {
  return WORK_TOOL_REQUESTS[channel].response === toolTextSchema;
}

type Callback = (...args: never[]) => unknown;

/** The callback a request's slot names on these callbacks, if they have it. */
export function slotOf(
  callbacks: CrewmateToolDelegate | undefined,
  channel: WorkToolChannel,
): ((...args: unknown[]) => unknown) | undefined {
  const [member, inner] = WORK_TOOL_REQUESTS[channel].slot.split(".") as [string, string?];
  const held = (callbacks as Record<string, unknown> | undefined)?.[member];
  if (inner === undefined)
    return typeof held === "function" ? (held as Callback as never) : undefined;
  const binding = held as Record<string, unknown> | undefined;
  const method = binding?.[inner];
  return typeof method === "function"
    ? (...args: unknown[]) => (method as (...a: unknown[]) => unknown).apply(binding, args)
    : undefined;
}

/**
 * Callbacks holding, at each request's slot, what `make` gives for that
 * request; a binding such as knowledge gathers its members into one object.
 */
export function slotsOf(
  make: (channel: WorkToolChannel) => ((...args: never[]) => unknown) | undefined,
): Partial<CrewmateToolDelegate> {
  const out: Record<string, unknown> = {};
  for (const [channel, { slot }] of toolEntries()) {
    const callback = make(channel);
    if (!callback) continue;
    const [member, inner] = slot.split(".") as [string, string?];
    if (inner === undefined) out[member] = callback;
    else out[member] = { ...(out[member] as object | undefined), [inner]: callback };
  }
  return out as Partial<CrewmateToolDelegate>;
}

/**
 * The forwarders a computer that runs work gives a crewmate's tools: each
 * callback's arguments sent as its request within `deadline`, which spans
 * the request and ends with the tool's own cancellation, and its answer
 * read back. `send` asks one request and answers what the home said.
 */
export function forwardedCallbacks(
  send: (
    channel: WorkToolChannel,
    args: readonly unknown[],
    signal: AbortSignal,
  ) => Promise<unknown>,
  deadline: <T>(
    channel: WorkToolChannel,
    run: (signal: AbortSignal) => Promise<T>,
    toolSignal?: AbortSignal,
  ) => Promise<T>,
): Partial<CrewmateToolDelegate> {
  return slotsOf(
    (channel) =>
      (...args: unknown[]) =>
        deadline(
          channel,
          (signal) => send(channel, args.slice(0, arity(channel)), signal),
          args[arity(channel)] as AbortSignal | undefined,
        ),
  );
}

/**
 * Each callback behind one of the app's own tools, wrapped by `wrap` with
 * the tool and request it answers: the home's limit runs every one alike.
 */
export function wrapToolSlots<D extends Partial<CrewmateToolDelegate>>(
  callbacks: D,
  wrap: (
    tool: WorkTool,
    channel: WorkToolChannel,
    call: (...args: unknown[]) => unknown,
  ) => (...args: unknown[]) => unknown,
): D {
  const held = slotsOf((channel) => {
    const call = slotOf(callbacks, channel);
    return call && wrap(WORK_TOOL_REQUESTS[channel].tool, channel, call);
  });
  const out: Record<string, unknown> = { ...callbacks };
  for (const [member, value] of Object.entries(held))
    out[member] =
      typeof value === "function" ? value : { ...(out[member] as object), ...(value as object) };
  return out as D;
}

// -- What the build checks ---------------------------------------------------

type Entry<C extends WorkToolChannel> = (typeof WORK_TOOL_REQUESTS)[C];
type SlotName = keyof CrewmateToolDelegate | `knowledge.${keyof KnowledgeBinding}`;
type SlotCallback<S> = S extends `knowledge.${infer M extends keyof KnowledgeBinding}`
  ? KnowledgeBinding[M]
  : S extends keyof CrewmateToolDelegate
    ? NonNullable<CrewmateToolDelegate[S]>
    : never;
type Args<C extends WorkToolChannel> = Parameters<
  Extract<SlotCallback<Entry<C>["slot"]>, (...args: never[]) => unknown>
>;
type Wire<C extends WorkToolChannel> = z.infer<Entry<C>["request"]>[0];
/** The fields of an argument that is an object; none of a word, a number or anything else. */
type FieldsOf<T> =
  NonNullable<T> extends readonly unknown[]
    ? never
    : NonNullable<T> extends object
      ? keyof NonNullable<T>
      : never;

/** The fields of each argument `A` takes that its request field in `K`, by position, has no place for. */
type UncarriedAt<A extends readonly unknown[], K, W> = K extends readonly [
  ...infer Before extends readonly string[],
  infer Last extends string,
]
  ? Exclude<FieldsOf<A[Before["length"]]>, FieldsOf<W[Last & keyof W]>> | UncarriedAt<A, Before, W>
  : never;

/** Each callback field with no place in its request. */
type Uncarried<C extends WorkToolChannel> = Entry<C>["carries"] extends "fields"
  ? Exclude<FieldsOf<Args<C>[0]>, keyof Wire<C>>
  : UncarriedAt<Args<C>, Entry<C>["carries"], Wire<C>>;

/**
 * The callback fields a request leaves out on purpose, each with why: what
 * the home resolves itself, or what the computer refuses before sending.
 */
type NotCarried = {
  /** The home resolves these, and only the first mate declares the rest (`EmittedCardInput`). */
  "inf:work:card": "taskId" | "reviewTaskId" | "attachment" | "risk" | "afterMerge" | "aboutTask";
  /**
   * The home reads the captain's words itself, from the card `captainWordsFrom`
   * names, and keeps an ask's whole words itself when it cuts them (`deliveredAsk`).
   */
  "inf:work:report": "captainWords" | "whole";
  /** A release file never leaves its computer: the forwarder refuses it (`PLACED_RELEASE_FILE_REFUSAL`). */
  "inf:work:github-write": "file";
};

/**
 * The arguments a request carries, then the tool's cancellation: a callback
 * taking any other count would leave an argument unsent, or hand it to the
 * forwarder as the cancellation (`forwardedCallbacks`).
 */
type Takes<C extends WorkToolChannel> = Entry<C>["carries"] extends readonly unknown[]
  ? [...Entry<C>["carries"], AbortSignal]
  : [object, AbortSignal];

/** A callback that takes other arguments than its request carries and the cancellation. */
type Misshapen<C extends WorkToolChannel> = Required<Args<C>>["length"] extends Takes<C>["length"]
  ? Required<Args<C>> extends readonly [...unknown[], infer Last]
    ? AbortSignal extends Last
      ? never
      : "its last argument is not the cancellation"
    : never
  : "takes another count of arguments than it carries";

/** A name in `carries` its request has no field for. */
type Unplaced<C extends WorkToolChannel> = Entry<C>["carries"] extends readonly string[]
  ? Exclude<Entry<C>["carries"][number], keyof Wire<C>>
  : never;

type Missing = {
  [C in WorkToolChannel]:
    | `${C} ${Exclude<Uncarried<C>, NotCarried[C & keyof NotCarried]> & string}`
    | `${C} ${Misshapen<C>}`
    | `${C} carries ${Unplaced<C> & string}`;
}[WorkToolChannel];

/** A slot that names no callback: a typo would leave its tool unanswered on both sides. */
type UnknownSlot = Exclude<Entry<WorkToolChannel>["slot"], SlotName>;

/** Fails the build when `T` names anything: each name is a fault to fix. */
type None<T extends never> = T;

/**
 * Fails the build when a crewmate tool's callback has a field its work
 * request has no place for, or a request names no callback (INF-8661's
 * plan, part 8): a field the computer cannot send never reaches the home.
 * A callback must take exactly the arguments its request carries and then
 * its cancellation, and each name it carries must be a request field. A card's actions, its
 * browser handoff and the card tool's refusal record are checked one level
 * further, since their fields are read by name at the home.
 */
export type PlacedToolFieldCoverage = None<
  | Missing
  | UnknownSlot
  | Exclude<
      keyof DeclaredAction,
      keyof InvokeRequest<"inf:work:card">[0]["card"]["actions"][number]
    >
  | Exclude<
      keyof NonNullable<DeclaredCardInput["browserHandoff"]>,
      keyof NonNullable<InvokeRequest<"inf:work:card">[0]["card"]["browserHandoff"]>
    >
  | Exclude<
      keyof Parameters<NonNullable<CrewmateToolDelegate["onCardRefused"]>>[0],
      keyof InvokeRequest<"inf:work:card-refused">[0]["refusal"]
    >
>;
