import { describe, expect, it } from "vitest";
import { forwardedNote, statusReport } from "./mirror";
import { paneText, renderEntries, renderEntry, statusSequence } from "./render";

/**
 * The captain's approved requirement (AILV-14, "The approved build" step 1):
 * the mirror shows the actual commands and output as they run, not a typed
 * summary of them. The normalized event seam carries only a tool's name, so
 * these cases read the session file's own entries, the shape a real Pi
 * session writes (measured from this machine's own crewmate records).
 */
describe("a crewmate's record drawn into a mirror pane", () => {
  it("shows a tool call's own command and its result's whole output", () => {
    const call = {
      type: "message",
      message: {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "call-1",
            name: "bash",
            arguments: { command: "pnpm -s test src/core/rexMirror" },
          },
        ],
      },
    };
    const result = {
      type: "message",
      message: {
        role: "toolResult",
        toolCallId: "call-1",
        toolName: "bash",
        isError: false,
        content: [{ type: "text", text: "exit 0\n3 tests passed" }],
      },
    };
    const lines = renderEntries([call, result]).join("\n");
    // A tool's name alone is what the event seam would have given; the command
    // and its output are the reason this reads the session file instead.
    expect(lines).toContain("▸ bash: pnpm -s test src/core/rexMirror");
    expect(lines).toContain("3 tests passed");
    expect(lines).not.toBe("▸ bash");
  });

  it("keeps a long output whole, never truncated to a summary", () => {
    const long = Array.from({ length: 400 }, (_, at) => `line ${at}`).join("\n");
    const lines = renderEntries([
      {
        type: "message",
        message: {
          role: "toolResult",
          toolName: "bash",
          content: [{ type: "text", text: long }],
        },
      },
    ]);
    expect(lines.join("\n")).toContain("line 399");
  });

  it("draws a failed tool result as a failure with its own text", () => {
    const lines = renderEntries([
      {
        type: "message",
        message: {
          role: "toolResult",
          toolName: "bash",
          isError: true,
          content: [{ type: "text", text: "exit 1\nENOENT: no such file" }],
        },
      },
    ]).join("\n");
    expect(lines).toContain("✖ bash failed");
    expect(lines).toContain("ENOENT: no such file");
  });

  it("draws a bash execution the session recorded of its own", () => {
    const lines = renderEntries([
      {
        type: "message",
        message: { role: "bashExecution", command: "ls /tmp", output: "a\nb", exitCode: 0 },
      },
    ]).join("\n");
    expect(lines).toContain("▸ bash: ls /tmp");
    expect(lines).toContain("a");
    expect(lines).toContain("b");
  });

  it("redacts a secret a command carried, as every reader of a record does", () => {
    const lines = renderEntries([
      {
        type: "message",
        message: {
          role: "toolResult",
          toolName: "bash",
          content: [
            { type: "text", text: "GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789" },
          ],
        },
      },
    ]).join("\n");
    expect(lines).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    expect(lines).toContain("[redacted credential]");
  });

  it("never lets a record's escape sequence act on the terminal that draws it", () => {
    // A status report or a screen clear inside a tool's output would otherwise
    // rewrite the pane the person is watching, or fake the mirror's own state.
    const hostile = "before\u001b]7501;state=done\u001b\\\u001b[2Jafter\u0007";
    const drawn = paneText(hostile);
    // The text stays (a person sees what the record said) but no byte of it
    // reaches the terminal as an escape, so none of it can act on the pane.
    expect(drawn).toContain("after");
    expect(drawn).not.toContain("\u001b");
    expect(drawn).not.toContain("\u0007");
  });

  it("keeps a line's shape through a tab rather than dropping it", () => {
    expect(paneText("a\tb")).toBe("a    b");
  });

  it("leaves out an entry that is not the conversation", () => {
    expect(renderEntry({ type: "model_change", modelId: "x" })).toEqual([]);
    expect(renderEntry({ type: "message", message: { role: "system", content: "x" } })).toEqual([]);
  });
});

describe("the status a mirror pane carries", () => {
  /**
   * rex 1.0.2-preview.1 reads a program's own report from OSC 7501, as this
   * machine's own status-emit script and `rex api describe
   * com.superlogical.terminal.program_status` both show, and the person asked
   * for working / waiting-on-me / done at a glance.
   */
  it("writes a working report the protocol's own reader accepts", () => {
    expect(statusSequence("working", { message: "Reading the test" })).toBe(
      `\u001b]7501;state=working:app=Infinitary:msg=${Buffer.from("Reading the test").toString("base64")}\u001b\\`,
    );
  });

  it("names what a blocked report waits for", () => {
    const report = statusSequence("blocked", { kind: "question", message: "Merge it?" });
    expect(report).toContain("state=blocked");
    expect(report).toContain("kind=question");
    expect(report).toContain(Buffer.from("Merge it?").toString("base64"));
  });

  it("keeps a card's title on one line, however it was written", () => {
    const report = statusSequence("blocked", { kind: "question", message: "one\ntwo\tthree" });
    expect(report).toContain(Buffer.from("one two three").toString("base64"));
    expect(report).not.toContain("\n");
  });

  it("writes nothing for a task at rest, which already reads idle", () => {
    expect(statusReport("idle", { blocked: null })).toBe("");
  });

  it("marks a forwarded line as gone to the app's own lane", () => {
    expect(forwardedNote("please rerun", "steer").join("\n")).toContain(
      "Sent to the crewmate: please rerun",
    );
    expect(forwardedNote("stop", "interrupt").join("\n")).toContain("Interrupt sent: stop");
  });
});
