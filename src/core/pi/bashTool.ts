import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { type Static, Type } from "typebox";
import type { BashOutcome } from "../jobs/jobManager";
import { backgroundJobReceipt } from "./bashWords";

/**
 * The event-driven bash tool (R2): Infinitary-owned, replacing blocking bash.
 * A command that finishes within the 3-second cap returns its output like
 * ordinary bash; anything longer continues as a background job whose EXIT
 * wakes the owning session - the Firstmate agent through the durable inbox,
 * a Pi crewmate as its next turn. Nothing polls, and no tool call can hold
 * the agent away from the user (the captain's round-2 requirement).
 *
 * Confinement is deliberately Pi-native (captain decision): the command
 * runs from the session's own working directory with no jail or sandbox;
 * the system prompt steers use, the tool does not.
 */

const BASH_PARAMETERS = Type.Object({
  command: Type.String({ description: "The command, run with bash -c" }),
  background: Type.Optional(Type.Boolean({ description: "Start as a background job immediately" })),
  // The line the task's record shows for this call (docs/task-record.md,
  // "A crewmate's actions"); the command does not read it.
  description: Type.Optional(
    Type.String({
      description:
        'What the command does, in one short line of plain words in the active voice, such as "Run the unit tests". The task\'s record shows it to the captain.',
    }),
  ),
});

/** The arguments the crewmate's bash takes in place of Pi's own. */
export type EventBashInput = Static<typeof BASH_PARAMETERS>;

export type BashRunner = (input: EventBashInput) => Promise<BashOutcome>;

/** Maximum background jobs allowed to start within a single crewmate turn. */
export const MAX_BACKGROUND_JOBS_PER_TURN = 5;

// i18n-exempt: tool refusal served only to the model.
export const SLEEP_COMMAND_REFUSAL =
  "Shell sleep commands are refused in bash. End your turn and wait for background job exit notifications, or use report(check_back) when you need to wait on time or an outside event.";

export function backgroundJobCapRefusal(limit: number): string {
  // i18n-exempt: tool refusal served only to the model.
  return `Background job cap reached for this turn (${limit} background jobs already started). End your turn and wait for background job exit notifications, or use report(check_back) before running more shell commands.`;
}

const SLEEP_EXECUTABLES = new Set(["sleep", "/bin/sleep", "/usr/bin/sleep"]);
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * Reports whether `command`'s leading executable is `sleep` (bare or
 * path-qualified), peeling leading whitespace, comments, subshell/group
 * openers, environment assignments, and transparent wrappers (`env`,
 * `command`, `exec`, `nohup`, `time`). Non-leading `sleep` calls (such as
 * `start-server && sleep 1 && curl ...`) and arguments (`echo "sleep 10"`)
 * return false.
 */
export function isLeadingSleepCommand(command: string): boolean {
  let i = 0;
  const len = command.length;

  const isSpace = (ch: string | undefined): boolean =>
    ch === " " || ch === "\t" || ch === "\r" || ch === "\n";

  const isSep = (ch: string | undefined): boolean =>
    ch === undefined ||
    isSpace(ch) ||
    ch === ";" ||
    ch === "&" ||
    ch === "|" ||
    ch === "(" ||
    ch === ")" ||
    ch === "<" ||
    ch === ">";

  const skipSpaceAndComments = (): void => {
    while (i < len) {
      while (i < len && isSpace(command[i])) i += 1;
      if (command[i] === "#") {
        while (i < len && command[i] !== "\n") i += 1;
      } else {
        break;
      }
    }
  };

  const peelOpeners = (): void => {
    while (i < len) {
      skipSpaceAndComments();
      const ch = command[i];
      if (ch === "(") {
        i += 1;
      } else if ((ch === "{" || ch === "!") && (i + 1 === len || isSpace(command[i + 1]))) {
        i += 1;
      } else {
        break;
      }
    }
  };

  const readWord = (): { raw: string; unquoted: string } | undefined => {
    skipSpaceAndComments();
    if (i >= len || isSep(command[i]) || command[i] === "}") return undefined;
    const start = i;
    let unquoted = "";
    while (i < len && !isSep(command[i])) {
      const ch = command[i];
      if (ch === "'") {
        i += 1;
        while (i < len && command[i] !== "'") {
          unquoted += command[i];
          i += 1;
        }
        if (i < len && command[i] === "'") i += 1;
      } else if (ch === '"') {
        i += 1;
        while (i < len && command[i] !== '"') {
          if (command[i] === "\\" && i + 1 < len) {
            i += 1;
          }
          unquoted += command[i];
          i += 1;
        }
        if (i < len && command[i] === '"') i += 1;
      } else if (ch === "\\") {
        i += 1;
        if (i < len) {
          unquoted += command[i];
          i += 1;
        }
      } else {
        unquoted += ch;
        i += 1;
      }
    }
    return { raw: command.slice(start, i), unquoted };
  };

  peelOpeners();

  let next = readWord();
  while (next) {
    if (ENV_ASSIGNMENT.test(next.raw)) {
      next = readWord();
      continue;
    }

    const exe = next.unquoted;
    if (exe === "command") {
      next = readWord();
      while (next?.unquoted.startsWith("-") && next.unquoted !== "-") {
        if (next.unquoted === "--") {
          next = readWord();
          break;
        }
        if (next.unquoted.includes("v") || next.unquoted.includes("V")) return false;
        next = readWord();
      }
      continue;
    }

    if (exe === "exec") {
      next = readWord();
      while (next?.unquoted.startsWith("-") && next.unquoted !== "-") {
        if (next.unquoted === "--") {
          next = readWord();
          break;
        }
        if (next.unquoted === "-a") readWord();
        next = readWord();
      }
      continue;
    }

    if (exe === "env") {
      next = readWord();
      while (next) {
        if (next.unquoted === "--") {
          next = readWord();
          break;
        }
        if (next.unquoted.startsWith("-") && next.unquoted !== "-") {
          if (next.unquoted === "-u" || next.unquoted === "-C") {
            readWord();
          } else if (next.unquoted === "-S") {
            const splitArg = readWord();
            if (splitArg && isLeadingSleepCommand(splitArg.unquoted)) return true;
          }
          next = readWord();
          continue;
        }
        if (ENV_ASSIGNMENT.test(next.raw)) {
          next = readWord();
          continue;
        }
        break;
      }
      continue;
    }

    if (exe === "nohup" || exe === "time") {
      next = readWord();
      while (next?.unquoted.startsWith("-") && next.unquoted !== "-") {
        if (next.unquoted === "--") {
          next = readWord();
          break;
        }
        next = readWord();
      }
      continue;
    }

    return SLEEP_EXECUTABLES.has(exe);
  }

  return false;
}

export type EventBashOptions = {
  /**
   * Identifies the current session turn; when its value changes, the
   * per-turn background-job counter resets. Absent keeps all calls on one turn.
   */
  turn?: () => number;
  /** Maximum background jobs allowed to start within one turn. Defaults to `MAX_BACKGROUND_JOBS_PER_TURN`. */
  maxBackgroundJobsPerTurn?: number;
};

export function createEventBashTool(
  runner: BashRunner,
  options: EventBashOptions = {},
): ToolDefinition {
  const maxBackgroundJobs = options.maxBackgroundJobsPerTurn ?? MAX_BACKGROUND_JOBS_PER_TURN;
  let lastTurn = options.turn?.() ?? 0;
  let backgroundJobsInTurn = 0;

  return defineTool({
    name: "bash",
    label: "Bash",
    description: [
      "Run a shell command. Finishes within 3 seconds: you get the output now.",
      "Longer: it continues as a background job and its result reaches you as a",
      "later message when the process exits - so end your turn instead of",
      "waiting. Pass background true for known-long commands (builds, test",
      "suites, watchers); a blocking waiter is a fine way to be woken by an",
      "outside event.",
    ].join(" "),
    parameters: BASH_PARAMETERS,
    execute: async (_toolCallId, params) => {
      const currentTurn = options.turn?.() ?? 0;
      if (currentTurn !== lastTurn) {
        lastTurn = currentTurn;
        backgroundJobsInTurn = 0;
      }
      if (isLeadingSleepCommand(params.command)) {
        throw new Error(SLEEP_COMMAND_REFUSAL);
      }
      if (backgroundJobsInTurn >= maxBackgroundJobs) {
        throw new Error(backgroundJobCapRefusal(maxBackgroundJobs));
      }
      // Reserve a slot synchronously for explicit background calls so a parallel
      // batch in one assistant turn cannot overshoot the per-turn cap.
      const reservedBackground = params.background === true;
      if (reservedBackground) backgroundJobsInTurn += 1;
      let outcome: BashOutcome;
      try {
        outcome = await runner({
          command: params.command,
          ...(params.background !== undefined ? { background: params.background } : {}),
        });
      } catch (error) {
        if (
          reservedBackground &&
          (options.turn?.() ?? 0) === currentTurn &&
          lastTurn === currentTurn
        ) {
          backgroundJobsInTurn = Math.max(0, backgroundJobsInTurn - 1);
        }
        throw error;
      }
      if (outcome.kind === "done") {
        if (
          reservedBackground &&
          (options.turn?.() ?? 0) === currentTurn &&
          lastTurn === currentTurn
        ) {
          backgroundJobsInTurn = Math.max(0, backgroundJobsInTurn - 1);
        }
        return {
          content: [
            {
              type: "text",
              text: `exit ${outcome.exitCode ?? "by signal"}\n${outcome.output || "(no output)"}`,
            },
          ],
          details: {},
        };
      }
      if (
        !reservedBackground &&
        (options.turn?.() ?? 0) === currentTurn &&
        lastTurn === currentTurn
      ) {
        backgroundJobsInTurn += 1;
      }
      return {
        content: [
          {
            type: "text",
            text: backgroundJobReceipt(outcome.jobId, outcome.tail),
          },
        ],
        details: {},
      };
    },
  }) as ToolDefinition;
}
