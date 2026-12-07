import { execFile } from "node:child_process";
import { join } from "node:path";
import { windowsBash } from "../pi/windowsBash";

/**
 * The Rex server as the mirror reaches it (docs/rex-mirror.md, "Talking to
 * Rex"): the rex command line as the person installed it, over its own local
 * socket, and nothing else.
 *
 * Rex is preview software whose API moves, so the mirror reads what this build
 * speaks at runtime (`rex version`, `rex api describe`) rather than trusting
 * the version and flag names a document pinned — the plan this bridge was built
 * from named rex 0.1.0-preview.26 with an input API this build no longer
 * offers. Everything the mirror itself calls is a verb the whole 1.0 line has
 * had: `new`, `ls`, `send`, `kill`.
 *
 * Every call is bounded, so a Rex server that stops answering costs the mirror
 * one timeout and never the app's own work.
 */
/**
 * What a rex call answered. `why` is a code or the command's own error text,
 * which only the log keeps: a person reads the mirror's catalog words instead.
 */
export type RexAnswer = { ok: true; stdout: string } | { ok: false; why: string };

/** The answer for a computer with no `rex` command, which the log names. */
const NOT_INSTALLED: RexAnswer = { ok: false, why: "not-installed" };

/** What this rex build says it is, read from `rex version` (needs no server). */
export type RexBuild = { version: string; revision: number; oldest: number };

export type PaneProgram = {
  /** The command Rex runs in the mirror's terminal block. */
  command: string[];
  /** The environment that points it at the task's two files. */
  env: Record<string, string>;
};

export type RexCli = {
  /** What this build is, or null when the command is missing or answers nothing like rex. */
  describe: () => Promise<RexBuild | null>;
  /** The sessions the server holds, by label, as `rex ls --json` reports them; null when it cannot be asked. */
  sessions: () => Promise<{ label: string; id: string }[] | null>;
  /** One session per label: its id, or a refusal. */
  newSession: (options: {
    label: string;
    command: string[];
    cwd: string;
    env: Record<string, string>;
  }) => Promise<RexAnswer>;
  /** Submit one line to a session's pane: the paste and its Enter as one write. */
  submit: (session: string, text: string) => Promise<RexAnswer>;
  /** End a session and everything in it. */
  kill: (session: string) => Promise<RexAnswer>;
};

/** How long one Rex command may take before the mirror treats it as missing. */
export const REX_CALL_TIMEOUT_MS = 10_000;

function run(rex: string, args: string[], timeoutMs = REX_CALL_TIMEOUT_MS): Promise<RexAnswer> {
  return new Promise((resolve) => {
    execFile(
      rex,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const reason =
            String(stderr || error.message)
              .trim()
              .split("\n")[0] ?? "";
          resolve({ ok: false, why: reason || String(error.message) });
          return;
        }
        resolve({ ok: true, stdout: String(stdout) });
      },
    );
  });
}

export type RexCliOptions = {
  /** Where the app keeps its own files, for the pane program beside them. */
  resources: { packaged: boolean; resourcesDir: string; appDir: string };
  /** The found `rex`, or a lookup that answers null on a computer without it. */
  findRex: () => string | null;
};

/**
 * The rex command and the pane program, as one small client. The pane program
 * ships beside the app and runs through the shell the app already uses for a
 * crewmate's commands, so a Windows PC gets its Git Bash and a Mac or Linux
 * home its `/bin/sh`.
 */
export function createRexCli(options: RexCliOptions): RexCli {
  const rex = options.findRex();
  return {
    async describe() {
      if (!rex) return null;
      const version = await run(rex, ["version"]);
      if (!version.ok) return null;
      const first = version.stdout.trim().split("\n")[0]?.trim() ?? "";
      const match = /api:\s*revision\s+(\d+)\s*\(supports\s+(\d+)/i.exec(version.stdout);
      if (!/^rex\s/i.test(first) || !match) return null;
      return {
        version: first.replace(/^rex\s+/i, ""),
        revision: Number(match[1]),
        oldest: Number(match[2]),
      };
    },
    async sessions() {
      if (!rex) return null;
      const answer = await run(rex, ["ls", "--json"]);
      if (!answer.ok) return null;
      try {
        const parsed: unknown = JSON.parse(answer.stdout);
        const rows =
          parsed &&
          typeof parsed === "object" &&
          Array.isArray((parsed as { sessions?: unknown }).sessions)
            ? ((parsed as { sessions: unknown[] }).sessions ?? [])
            : [];
        return rows.flatMap((row) => {
          if (!row || typeof row !== "object") return [];
          const record = row as Record<string, unknown>;
          const id = typeof record.session_id === "string" ? record.session_id : null;
          const label = typeof record.label === "string" ? record.label : null;
          return id && label ? [{ id, label }] : [];
        });
      } catch {
        return null;
      }
    },
    async newSession({ label, command, cwd, env }) {
      if (!rex) return NOT_INSTALLED;
      return run(rex, [
        "new",
        label,
        "--cwd",
        cwd,
        ...Object.entries(env).flatMap(([name, value]) => ["--env", `${name}=${value}`]),
        "--json",
        "--",
        ...command,
      ]);
    },
    async submit(session, text) {
      if (!rex) return NOT_INSTALLED;
      // `--submit` pastes the line and presses Enter as one write, so nothing
      // can land between them; the mirror never sends raw keystrokes.
      return run(rex, ["send", "--session", session, "--submit", text]);
    },
    async kill(session) {
      if (!rex) return NOT_INSTALLED;
      return run(rex, ["kill", session]);
    },
  };
}

/** The pane program's path, beside the app's other bundled commands. */
export function paneProgramFor(resources: RexCliOptions["resources"]): string {
  return resources.packaged
    ? join(resources.resourcesDir, "rex-pane", "pane.sh")
    : join(resources.appDir, "resources", "rex-pane", "pane.sh");
}

/** The command that runs a mirror's pane, in the shell this computer already uses. */
export function paneCommandFor(
  resources: RexCliOptions["resources"],
  files: { render: string; typed: string },
): PaneProgram {
  const script = paneProgramFor(resources);
  const bash = windowsBash();
  return {
    command: bash ? [bash, script] : ["/bin/sh", script],
    env: { REX_MIRROR_RENDER: files.render, REX_MIRROR_TYPED: files.typed },
  };
}

/**
 * The label a task's mirror session carries. It is the mirror's key: a second
 * start finds the session by this label instead of creating another, so a task
 * never collects a second pane.
 */
export function rexMirrorLabel(taskId: string, key: string | null): string {
  const suffix = (key ?? taskId).replace(/[^A-Za-z0-9-]/g, "").slice(0, 24);
  return `infinitary-${suffix}`;
}
