import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  scriptedClaudeFactory,
  scriptedClaudeQuery,
  scriptedRecordsFlushed,
} from "../../../tests/helpers/scriptedClaudeQuery";
import { seatSpec } from "../../../tests/helpers/seatSession";
import type { ModelSession, SessionEvent, SessionSpec } from "../session/session";
import { encodeClaudeProjectDir } from "./claudeTranscript";

/**
 * Intent (INF-8535, the captain's report "claude as first mate no longer
 * works ... retry doesn't work either"): an account's own-folder sign-in
 * moves it out of the Terminal's folder while the first mate's session, or a
 * crewmate's, stays open. The next turn on that same session continues the
 * conversation in the new folder, with no restart or model switch.
 *
 * The stand-in client does what the real one was measured doing (the
 * integration file runs the real one): it runs in the folder
 * CLAUDE_CONFIG_DIR names, the Terminal's when none is named, writes each
 * prompt to its transcript there, and a resume it has no transcript for
 * there fails with "No conversation found with session ID: <id>".
 */

afterEach(scriptedRecordsFlushed);

const CWD = "/tmp/firstmate/home";

function transcriptAt(folder: string, id: string): string {
  return join(folder, "projects", encodeClaudeProjectDir(CWD), `${id}.jsonl`);
}

function moveBox() {
  const home = scratchDir("infinitary-claude-folder-move-");
  const terminal = join(home, ".claude");
  const own = join(home, ".claude-infinitary-acct");
  mkdirSync(terminal, { recursive: true });
  mkdirSync(own, { recursive: true });
  // The account's folder record: the Terminal's until its sign-in, its own after.
  const account = { folder: terminal };
  const scripted = scriptedClaudeQuery({
    onInput: (message, emit) => {
      const attachment = scripted.harness();
      const folder = attachment.options.env?.CLAUDE_CONFIG_DIR ?? terminal;
      const resume = attachment.options.resume;
      const id = resume ?? attachment.options.sessionId;
      if (!id) throw new Error("the client was given no session id");
      if (resume && !existsSync(transcriptAt(folder, resume))) {
        setImmediate(() =>
          attachment.fail(
            new Error(
              `Claude Code returned an error result: No conversation found with session ID: ${resume}`,
            ),
          ),
        );
        return;
      }
      mkdirSync(join(folder, "projects", encodeClaudeProjectDir(CWD)), { recursive: true });
      appendFileSync(
        transcriptAt(folder, id),
        `${JSON.stringify({ type: "user", uuid: message.uuid, message: message.message })}\n`,
      );
      emit({ type: "system", subtype: "session_state_changed", state: "running" });
      emit({ type: "user", isReplay: true, uuid: message.uuid, message: message.message });
      emit({ type: "result", subtype: "success", is_error: false, result: "Aye." });
      emit({ type: "system", subtype: "session_state_changed", state: "idle" });
    },
  });
  const factory = scriptedClaudeFactory({
    configDir: terminal,
    configDirOf: () => account.folder,
    loginFolders: () => [terminal, own],
    env: () => ({ PATH: "/usr/bin", HOME: home }),
    query: scripted.factory,
  });
  const open = async (spec: SessionSpec) => {
    const session = await factory.open(spec);
    const failures: string[] = [];
    session.subscribe((event: SessionEvent) => {
      if (event.type === "turn_failed") failures.push(event.error);
    });
    return { session, failures };
  };
  return { home, terminal, own, account, scripted, open };
}

function seat(home: string): SessionSpec {
  return seatSpec({
    cwd: CWD,
    sessionsDir: join(home, "firstmate", "sessions"),
    claudeDir: join(home, "firstmate", "claude"),
    binding: { backend: "claude", accountId: "acct" },
    model: { provider: "anthropic-claude", id: "claude-opus-5-5" },
    tools: [],
    instructions: { text: "Answer in one line.", sha: "sha-1" },
  });
}

function crewmate(home: string): SessionSpec {
  return codingSpec({
    binding: { backend: "claude", accountId: "acct" },
    cwd: CWD,
    recordDir: join(home, "crewmates", "task", "sessions"),
  });
}

async function closeAll(session: ModelSession): Promise<void> {
  session.dispose();
  await session.closed();
}

describe("a live Claude session whose account moves into its own folder", () => {
  it.each([
    ["the first mate's", seat],
    ["a crewmate's", crewmate],
  ])(
    "%s session continues its conversation in the new folder on its next turn",
    async (_role, specOf) => {
      const box = moveBox();
      const { session, failures } = await box.open(specOf(box.home));
      const id = session.sessionId;
      await session.prompt("Remember the word cobalt.");
      expect(existsSync(transcriptAt(box.terminal, id))).toBe(true);
      // The own-folder sign-in: the session lets its client go, then the
      // account's record names its own folder.
      await session.detach?.();
      box.account.folder = box.own;

      await session.prompt("Which word?");

      expect(failures).toEqual([]);
      const attach = box.scripted.harness().options;
      expect(attach.env?.CLAUDE_CONFIG_DIR).toBe(box.own);
      expect(attach.resume).toBe(id);
      expect(session.sessionId).toBe(id);
      const carried = readFileSync(transcriptAt(box.own, id), "utf8");
      expect(carried).toContain("Remember the word cobalt.");
      expect(carried).toContain("Which word?");
      // The Terminal's copy stays where it was, untouched by the new turn.
      expect(readFileSync(transcriptAt(box.terminal, id), "utf8")).not.toContain("Which word?");
      await closeAll(session);
    },
  );

  it("retries the carry on the same open session's next turn when it failed on the move's first turn", async () => {
    const box = moveBox();
    const { session, failures } = await box.open(seat(box.home));
    const id = session.sessionId;
    await session.prompt("Remember the word cobalt.");
    await session.detach?.();
    box.account.folder = box.own;
    // The new folder refuses the copy: the turn fails as the captain saw it.
    chmodSync(box.own, 0o500);
    try {
      const stuck = await session.prompt("Which word?").then(
        () => failures.join("\n"),
        (caught: unknown) => String(caught),
      );
      expect(stuck).toContain(`No conversation found with session ID: ${id}`);
    } finally {
      chmodSync(box.own, 0o700);
    }
    const attaches = box.scripted.attachments.length;

    // The same open session's next turn tries the carry again (Retry on the
    // first mate's problem card reopens the session instead: the seat test
    // and tests/e2e/claude-folder-move.spec.ts own that).
    await session.prompt("Which word?");

    expect(box.scripted.attachments.length).toBe(attaches + 1);
    expect(box.scripted.harness().options.resume).toBe(id);
    expect(box.scripted.harness().options.env?.CLAUDE_CONFIG_DIR).toBe(box.own);
    const lines = readFileSync(transcriptAt(box.own, id), "utf8").trim().split("\n");
    expect(lines.filter((line) => line.includes("Remember the word cobalt."))).toHaveLength(1);
    expect(lines.filter((line) => line.includes("Which word?"))).toHaveLength(1);
    await closeAll(session);
  });

  it("starts in the new folder under its own id when it moved before its first turn", async () => {
    const box = moveBox();
    const { session, failures } = await box.open(seat(box.home));
    const id = session.sessionId;
    box.account.folder = box.own;

    await session.prompt("Hello.");

    expect(failures).toEqual([]);
    const attach = box.scripted.harness().options;
    expect(attach.resume).toBeUndefined();
    expect(attach.sessionId).toBe(id);
    expect(attach.env?.CLAUDE_CONFIG_DIR).toBe(box.own);
    expect(existsSync(transcriptAt(box.terminal, id))).toBe(false);
    await closeAll(session);
  });

  it("leaves a session on an account that never moves where it is", async () => {
    const box = moveBox();
    box.account.folder = box.own;
    const { session, failures } = await box.open(seat(box.home));
    const id = session.sessionId;
    await session.prompt("Remember the word cobalt.");
    await session.detach?.();

    await session.prompt("Which word?");

    expect(failures).toEqual([]);
    expect(box.scripted.harness().options.resume).toBe(id);
    expect(readFileSync(transcriptAt(box.own, id), "utf8")).toContain("Which word?");
    expect(existsSync(transcriptAt(box.terminal, id))).toBe(false);
    await closeAll(session);
  });
});
