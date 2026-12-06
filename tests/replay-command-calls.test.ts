import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import {
  cardIdFromCommandResult,
  resolveCrewCommandCall,
  tokenizeShellCommand,
  unwrapCommandResult,
} from "../scripts/replay/commandCalls.ts";
import { replaySession } from "../scripts/replay/engine.ts";
import { discoverSources } from "../scripts/replay-captain-session.ts";
import { frameServedInput } from "../src/shared/servedFrame.ts";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * Intent: INF-9584 part 4 (`replay-and-checks`).
 * The replay harness plays a recorded bridged task-command call through the
 * same card, report, progress and follow-up hooks as the direct tool call, so
 * a recording with command calls replays the same as one with tool calls.
 */

const at = (minute: number, second: number) => Date.UTC(2026, 9, 1, 9, minute, second);
const iso = (minute: number, second: number) => new Date(at(minute, second)).toISOString();
type Line = { at: number; message: Record<string, unknown> };

const user = (when: number, text: string): Line => ({
  at: when,
  message: { role: "user", content: [{ type: "text", text }] },
});
const call = (when: number, id: string, name: string, args: Record<string, unknown>): Line => ({
  at: when,
  message: {
    role: "assistant",
    provider: "replay",
    model: "recorded",
    stopReason: "toolUse",
    content: [{ type: "toolCall", id, name, arguments: args }],
  },
});
const result = (when: number, id: string, name: string, text: string): Line => ({
  at: when,
  message: {
    role: "toolResult",
    toolCallId: id,
    toolName: name,
    content: [{ type: "text", text }],
    isError: false,
  },
});
const said = (when: number, text: string): Line => ({
  at: when,
  message: {
    role: "assistant",
    provider: "replay",
    model: "recorded",
    stopReason: "stop",
    content: [{ type: "text", text }],
  },
});
const captain = (words: string) =>
  frameServedInput([
    { kind: "context", body: "[fm-op] context (not the user)\nrepos: []" },
    { kind: "user", body: `[user]\n${words}`, origin: "captain" },
  ]).text;

function shellQuote(arg: string): string {
  return `'${arg.replace(/'/g, "'\\''")}'`;
}

function buildRecording(mode: "tools" | "commands"): string {
  const root = scratchDir(`infinitary-replay-${mode}-`);
  const taskId = "cmd12345";
  const draftCardId = `card-${taskId}-draft-check`;
  const mainCardId = `card-${taskId}-choose-mode`;
  const cardActions = [
    { id: "use-fast", label: "Use fast mode", default: true },
    { id: "use-safe", label: "Use safe mode" },
  ];
  const cardBody = "<p>Pick which mode to ship.</p>";
  const followupArgs = {
    title: "Tighten parser edge case",
    goal: "Reject trailing garbage tokens on main.",
    why: "Observed on untouched main during audit.",
    blocks_me: false,
  };
  const reportText = "Intent\nVerified command replay.\n\nWhat changed\nAdded parity check.";

  const crewLines: Line[] =
    mode === "tools"
      ? [
          user(at(0, 5), "Build the replay parity check."),
          call(at(0, 6), "c1", "note_progress", { text: "Started checking command parity." }),
          result(at(0, 7), "c1", "note_progress", "Noted on your task's timeline."),
          call(at(0, 8), "c2", "emit_card", {
            id: "draft-check",
            title: "Draft check",
            body: "<p>Checking a draft note.</p>",
          }),
          result(at(0, 9), "c2", "emit_card", `Card shown: Draft check (${draftCardId})`),
          call(at(0, 10), "c3", "close_card", {
            card_id: draftCardId,
            reason: "replaced-by-decision",
          }),
          result(at(0, 11), "c3", "close_card", `Closed card "Draft check" (${draftCardId}).`),
          call(at(0, 12), "c4", "emit_card", {
            id: "choose-mode",
            title: "Choose mode",
            body: cardBody,
            actions: cardActions,
          }),
          result(at(0, 13), "c4", "emit_card", `Card shown: Choose mode (${mainCardId})`),
          call(at(0, 14), "c5", "file_followup", followupArgs),
          result(at(0, 15), "c5", "file_followup", "Filed follow-up."),
          said(at(0, 16), "Waiting on your choice."),
          user(at(0, 25), "Thread reply from captain: Which is safer?"),
          call(at(0, 26), "c6", "reply", {
            card_id: mainCardId,
            text: "Safe mode validates every token before dispatch.",
          }),
          result(at(0, 27), "c6", "reply", "Replied in thread."),
          call(at(0, 28), "c7", "report", {
            text: reportText,
            summary: "Answered mode question and finished.",
            finished: true,
          }),
          result(at(0, 29), "c7", "report", "Reported to first mate."),
          said(at(0, 30), "Done."),
        ]
      : [
          user(at(0, 5), "Build the replay parity check."),
          call(at(0, 6), "c1", "bash", {
            command: `infinitary-task-axi progress --text ${shellQuote("Started checking command parity.")}`,
          }),
          result(
            at(0, 7),
            "c1",
            "bash",
            encode({
              result: "Noted on your task's timeline.",
              help: ["Run `infinitary-task-axi`"],
            }),
          ),
          call(at(0, 8), "c2", "bash", {
            command: `infinitary-card-axi emit --id draft-check --title ${shellQuote("Draft check")} --body ${shellQuote("<p>Checking a draft note.</p>")}`,
          }),
          result(
            at(0, 9),
            "c2",
            "bash",
            encode({
              result: `Card shown: Draft check (${draftCardId})`,
              help: ["Run `infinitary-card-axi`"],
            }),
          ),
          call(at(0, 10), "c3", "bash", {
            command: `infinitary-card-axi close --card-id ${shellQuote(draftCardId)} --reason replaced-by-decision`,
          }),
          result(
            at(0, 11),
            "c3",
            "bash",
            encode({
              result: `Closed card "Draft check" (${draftCardId}).`,
              help: ["Run `infinitary-card-axi`"],
            }),
          ),
          call(at(0, 12), "c4", "bash", {
            command: `infinitary-card-axi emit --id choose-mode --title ${shellQuote("Choose mode")} --body ${shellQuote(cardBody)} --actions ${shellQuote(JSON.stringify(cardActions))}`,
          }),
          result(
            at(0, 13),
            "c4",
            "bash",
            encode({
              result: `Card shown: Choose mode (${mainCardId})`,
              help: ["Run `infinitary-card-axi`"],
            }),
          ),
          call(at(0, 14), "c5", "bash", {
            command: `infinitary-task-axi followup --title ${shellQuote(followupArgs.title)} --goal ${shellQuote(followupArgs.goal)} --why ${shellQuote(followupArgs.why)} --no-blocks-me`,
          }),
          result(
            at(0, 15),
            "c5",
            "bash",
            encode({ result: "Filed follow-up.", help: ["Run `infinitary-task-axi`"] }),
          ),
          said(at(0, 16), "Waiting on your choice."),
          user(at(0, 25), "Thread reply from captain: Which is safer?"),
          call(at(0, 26), "c6", "bash", {
            command: `infinitary-card-axi reply --card-id ${shellQuote(mainCardId)} --text ${shellQuote("Safe mode validates every token before dispatch.")}`,
          }),
          result(
            at(0, 27),
            "c6",
            "bash",
            encode({ result: "Replied in thread.", help: ["Run `infinitary-card-axi`"] }),
          ),
          call(at(0, 28), "c7", "bash", {
            command: `infinitary-task-axi report --text ${shellQuote(reportText)} --summary ${shellQuote("Answered mode question and finished.")} --finished`,
          }),
          result(
            at(0, 29),
            "c7",
            "bash",
            encode({ result: "Reported to first mate.", help: ["Run `infinitary-task-axi`"] }),
          ),
          said(at(0, 30), "Done."),
        ];

  const firstmateLines: Line[] = [
    user(at(0, 1), captain("Build the replay parity check.")),
    call(at(0, 2), "fm1", "spawn_crewmate", {
      title: "Build replay parity",
      goal: "Build the replay parity check.",
      repo: "infinitary",
    }),
    result(at(0, 3), "fm1", "spawn_crewmate", `Started crewmate on task ${taskId}`),
    said(at(0, 4), "Started a crewmate on the replay parity check."),
  ];

  const writeSession = (dirParts: string[], id: string, lines: Line[]) => {
    const dir = join(root, ...dirParts);
    mkdirSync(dir, { recursive: true });
    const entries = [
      { type: "session", version: 3, id, timestamp: iso(0, 0), cwd: "/wt" },
      ...lines.map((line, index) => ({
        type: "message",
        id: `${id}-m${index}`,
        timestamp: new Date(line.at).toISOString(),
        message: line.message,
      })),
    ];
    writeFileSync(
      join(dir, `2026-10-01T09-00-00-000Z_${id}.jsonl`),
      `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`,
    );
  };

  writeSession(["firstmate", "sessions"], "fm", firstmateLines);
  writeSession(["crewmates", taskId, "sessions"], "crew", crewLines);

  const tables = {
    tasks: [],
    cards: [
      {
        id: draftCardId,
        task_id: taskId,
        kind: "note",
        title: "Draft check",
        body: "<p>Checking a draft note.</p>",
        actions_json: "[]",
        created_at: at(0, 9),
        resolved_at: at(0, 11),
        chosen_action: "replaced-by-decision",
      },
      {
        id: mainCardId,
        task_id: taskId,
        kind: "decision",
        title: "Choose mode",
        body: cardBody,
        actions_json: JSON.stringify(cardActions),
        created_at: at(0, 13),
        resolved_at: null,
        chosen_action: null,
      },
    ],
    card_messages: [
      {
        id: 1,
        card_id: mainCardId,
        who: "captain",
        text: "Which is safer?",
        at: at(0, 24),
      },
    ],
    supervision_outcomes: [],
    captain_asks: [],
  };
  writeFileSync(join(root, "tables.json"), JSON.stringify(tables));
  return root;
}

describe("replay harness bridged command calls (INF-9584 part 4)", () => {
  it("replays a recording with bridged command calls the same as one with direct tool calls", async () => {
    const toolRoot = buildRecording("tools");
    const cmdRoot = buildRecording("commands");

    const fromTools = await replaySession(discoverSources({ name: "tools", root: toolRoot }));
    const fromCommands = await replaySession(discoverSources({ name: "commands", root: cmdRoot }));

    // Both recordings play both crewmate turns, withdraw the draft card,
    // deliver the captain's thread reply, file the follow-up, and report.
    expect(fromTools.fidelity.played_crewmate_turns).toBe(2);
    expect(fromCommands.fidelity).toEqual(fromTools.fidelity);
    expect(fromCommands.details.withdrawn_cards).toEqual(["Draft check"]);
    expect(fromCommands.details.withdrawn_cards).toEqual(fromTools.details.withdrawn_cards);
    expect(fromCommands.details.unplayed_crewmate_turns).toEqual([]);
    expect(fromCommands.details.unplayed_crewmate_turns).toEqual(
      fromTools.details.unplayed_crewmate_turns,
    );
    expect(fromCommands.metrics).toEqual(fromTools.metrics);
  });

  it("parses POSIX quoting, paths, Windows .cmd launchers, and ignores non-calls", () => {
    expect(tokenizeShellCommand(`infinitary-task-axi progress --text "hello \\"world\\""`)).toEqual(
      ["infinitary-task-axi", "progress", "--text", 'hello "world"'],
    );
    expect(tokenizeShellCommand("infinitary-task-axi progress --text 'unterminated")).toBeNull();

    expect(
      resolveCrewCommandCall("Bash", {
        command: `/usr/local/bin/infinitary-task-axi progress --text 'Step one'`,
      }),
    ).toEqual({ name: "note_progress", args: { text: "Step one" } });

    expect(
      resolveCrewCommandCall("bash", {
        command: `C:\\bin\\infinitary-card-axi.cmd close --card-id card-1 --reason obsolete`,
      }),
    ).toEqual({ name: "close_card", args: { card_id: "card-1", reason: "obsolete" } });

    // Help, bare commands, non-bridged shell commands, and non-bash tools are ignored.
    expect(
      resolveCrewCommandCall("bash", { command: "infinitary-task-axi report --help" }),
    ).toBeUndefined();
    expect(resolveCrewCommandCall("bash", { command: "infinitary-task-axi" })).toBeUndefined();
    expect(resolveCrewCommandCall("bash", { command: "git status" })).toBeUndefined();
    expect(
      resolveCrewCommandCall("read_file", { command: "infinitary-task-axi progress --text hi" }),
    ).toBeUndefined();

    // TOON result unwrapping and error handling.
    const toonCard = encode({ result: "Card shown: Test (card-abc-1)", help: ["next"] });
    expect(cardIdFromCommandResult(toonCard)).toBe("card-abc-1");
    expect(unwrapCommandResult(encode({ result: 'Closed card "Test" (card-abc-1).' }))).toBe(
      'Closed card "Test" (card-abc-1).',
    );
    expect(unwrapCommandResult(encode({ error: "Refused", code: "REFUSED" }))).toBeUndefined();
    expect(cardIdFromCommandResult(encode({ error: "Refused", code: "REFUSED" }))).toBeNull();
  });
});
