import { createHash } from "node:crypto";
import type { DroppedPath } from "@shared/attachments";
import { COMPOSER_NOTICE_WORDS } from "@shared/composer";
import type { ThisMac } from "@shared/devices";
import { MESSAGE_FILES_MAX_BYTES } from "@shared/pictureSets";
import { afterEach, describe, expect, it, vi } from "vitest";
import { takesAnyFiles } from "../app/composer";
import { useShellStore } from "../app/store";
import { card, resetShell, settle, viewOfOlderHome } from "../app/storeTestKit";
import { crewmateDestination, mainDestination, replyDestination } from "./destinations";
import { giveFiles } from "./intake";

function pdfBytes(size = 32): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set(new TextEncoder().encode("%PDF-1.4\n"));
  return bytes;
}

function makeFile(name: string, bytes: Uint8Array): File {
  const f = new File([bytes.buffer.slice(0) as ArrayBuffer], name);
  f.arrayBuffer = async () => bytes.buffer.slice(0) as ArrayBuffer;
  f.slice = ((start = 0, end = bytes.length) => ({
    arrayBuffer: async () => bytes.slice(start, end).buffer,
  })) as File["slice"];
  return f;
}

/** Exact-length base64 string for `bytes` binary bytes without random allocation overhead. */
function syntheticBase64(bytes: number): string {
  const groups = Math.floor(bytes / 3);
  const rem = bytes % 3;
  const body = "AAAA".repeat(groups);
  if (rem === 1) return `${body}AA==`;
  if (rem === 2) return `${body}AAA=`;
  return body;
}

afterEach(() => {
  resetShell();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("formal verification: view attached files (INF-8893 part 2)", () => {
  // Rule 1 (bounded): across every combination of machine role (home vs view), home capability
  // (message-any-files present vs absent), destination (main, reply, crewmate), and file outcome
  // (fits <=25 MB, overflows 25 MB, >25 MB with path, >25 MB without path), the one shared intake
  // implementation attaches chips iff home or view-with-anyFiles, turns >25 MB and overflowing
  // local files on home into reference chips with verified sha256, refuses older views with
  // file-other-mac, and refuses over-budget / >25 MB files on view-only computers with files-budget.
  it("rule 1 (bounded): exhaustive capability and file-size gating across home and view destinations", async () => {
    const configs: { label: string; thisMac: ThisMac }[] = [
      { label: "home", thisMac: { role: "home" as const, left: null } },
      {
        label: "view-with-any-files",
        thisMac: {
          ...viewOfOlderHome.thisMac,
          pictureSets: true as const,
          anyFiles: true as const,
        },
      },
      {
        label: "view-older-home",
        thisMac: { ...viewOfOlderHome.thisMac },
      },
    ];
    const cases = ["fits", "overflow", "over-25mb-path", "over-25mb-no-path"] as const;
    const destinations = ["main", "reply", "crewmate"] as const;

    for (const cfg of configs) {
      for (const destKind of destinations) {
        for (const fileCase of cases) {
          resetShell();
          let crewmateDraft = "";
          useShellStore.setState({
            thisMac: cfg.thisMac,
            cards: [card({ id: "card-1", status: "ready" })],
          });

          const dest =
            destKind === "main"
              ? mainDestination(
                  () => null,
                  () => false,
                )
              : destKind === "reply"
                ? replyDestination("card-1", () => null)
                : crewmateDestination("task-1", () => null, {
                    read: () => crewmateDraft,
                    write: (value) => {
                      crewmateDraft = value;
                    },
                  });

          const isHome = cfg.thisMac.role === "home";
          const canAttach = cfg.thisMac.role === "home" || cfg.thisMac.anyFiles === true;
          expect(takesAnyFiles(useShellStore.getState())).toBe(canAttach);
          expect(dest.takesPaths()).toBe(isHome);
          expect(dest.takesFiles?.()).toBe(canAttach);

          // Pre-fill 25 MB in the draft when testing budget overflow.
          if (fileCase === "overflow") {
            const fullChip = {
              id: "pre-full",
              name: "full.pdf",
              bytes: MESSAGE_FILES_MAX_BYTES,
              data: syntheticBase64(MESSAGE_FILES_MAX_BYTES),
            };
            if (destKind === "main") {
              useShellStore.setState({ attachedFiles: [fullChip] });
            } else {
              const key = destKind === "reply" ? "card-1" : "task-1";
              useShellStore.setState({ replyFiles: { [key]: [fullChip] } });
            }
          }

          const path = "/Users/me/report.pdf";
          const bytes =
            fileCase === "over-25mb-path" || fileCase === "over-25mb-no-path"
              ? pdfBytes(MESSAGE_FILES_MAX_BYTES + 1)
              : pdfBytes(128);
          const expectedSha = createHash("sha256").update(bytes).digest("hex");
          const droppedPath: DroppedPath =
            fileCase === "over-25mb-no-path"
              ? { kind: "no-path" }
              : fileCase === "over-25mb-path"
                ? { kind: "regular", path, bytes: bytes.length, sha256: expectedSha }
                : { kind: "regular", path };
          await giveFiles(dest, [makeFile("report.pdf", bytes)], {
            dropped: async () => droppedPath,
          });

          const state = useShellStore.getState();
          const key = destKind === "reply" ? "card-1" : "task-1";
          const heldFiles =
            destKind === "main" ? state.attachedFiles : (state.replyFiles[key] ?? []);
          const notice = destKind === "main" ? state.composerNotice : state.replyNotices[key];
          const text =
            destKind === "main"
              ? state.inputText
              : destKind === "reply"
                ? (state.replyDrafts["card-1"] ?? "")
                : crewmateDraft;

          if (fileCase === "fits") {
            if (canAttach) {
              expect(heldFiles.map((f) => f.name)).toEqual(["report.pdf"]);
              expect(notice).toBeFalsy();
              expect(text).toBe("");
            } else {
              expect(heldFiles).toEqual([]);
              expect(notice).toBe("file-other-mac");
              expect(text).toBe("");
            }
          } else if (fileCase === "overflow") {
            // The pre-filled chip stays; the overflowing file becomes a reference chip (home),
            // or is refused with files-budget (view-only) or file-other-mac (older view).
            if (isHome) {
              expect(heldFiles.map((f) => f.name)).toEqual(["full.pdf", "report.pdf"]);
              expect(heldFiles[1]).toMatchObject({
                name: "report.pdf",
                path,
                data: "",
                reference: true,
                sha256: expectedSha,
              });
              expect(text).toBe("");
              expect(notice).toBeFalsy();
            } else if (canAttach) {
              expect(heldFiles.map((f) => f.name)).toEqual(["full.pdf"]);
              expect(notice).toBe("files-budget");
              expect(COMPOSER_NOTICE_WORDS["files-budget"]).toContain("25 MB");
              expect(text).toBe("");
            } else {
              expect(heldFiles.map((f) => f.name)).toEqual(["full.pdf"]);
              expect(notice).toBe("file-other-mac");
              expect(text).toBe("");
            }
          } else if (fileCase === "over-25mb-path") {
            if (isHome) {
              expect(heldFiles).toMatchObject([
                {
                  name: "report.pdf",
                  path,
                  bytes: bytes.length,
                  data: "",
                  reference: true,
                  sha256: expectedSha,
                },
              ]);
              expect(text).toBe("");
              expect(notice).toBeFalsy();
            } else if (canAttach) {
              expect(heldFiles).toEqual([]);
              expect(notice).toBe("files-budget");
              expect(text).toBe("");
            } else {
              expect(heldFiles).toEqual([]);
              expect(notice).toBe("file-other-mac");
              expect(text).toBe("");
            }
          } else {
            expect(heldFiles).toEqual([]);
            if (isHome) {
              expect(notice).toBe("file-not-local");
            } else if (canAttach) {
              expect(notice).toBe("files-budget");
            } else {
              expect(notice).toBe("file-other-mac");
            }
            expect(text).toBe("");
          }
        }
      }
    }
  });

  // Send-time guard: if a view holds attached file chips and its home reconnects without
  // `message-any-files`, submitting refuses with `file-other-mac` and preserves the chips.
  it("refuses sending held attachedFiles when a view's home no longer lists message-any-files", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("window", {
      infinitary: {
        conversation: { send },
        app: { firstRun: vi.fn().mockResolvedValue({ gateOpen: false }) },
      },
    });
    const chip = { id: "f-1", name: "report.pdf", bytes: 12, data: syntheticBase64(12) };
    useShellStore.setState({
      thisMac: { ...viewOfOlderHome.thisMac },
      inputText: "Read this",
      attachedFiles: [chip],
    });
    useShellStore.getState().submit();
    await settle();
    expect(send).not.toHaveBeenCalled();
    expect(useShellStore.getState().composerNotice).toBe("file-other-mac");
    expect(useShellStore.getState().attachedFiles).toEqual([chip]);
  });

  // Send-time guard on card reply and card choice: if the home no longer lists `message-any-files`,
  // neither sends held attachedFiles and both preserve the held chips.
  it("refuses sending held reply and choice attachedFiles when a view's home lacks message-any-files", async () => {
    const reply = vi.fn().mockResolvedValue({ cardId: "card-1", messages: [] });
    const act = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("window", {
      infinitary: {
        cards: { reply, act },
        app: { firstRun: vi.fn().mockResolvedValue({ gateOpen: false }) },
      },
    });
    const chip = { id: "f-2", name: "spec.pdf", bytes: 12, data: syntheticBase64(12) };
    useShellStore.setState({
      thisMac: { ...viewOfOlderHome.thisMac },
      cards: [
        card({
          id: "card-1",
          status: "ready",
          actions: [{ id: "go", label: "Go", default: true }],
        }),
      ],
      replyDrafts: { "card-1": "See attached" },
      replyFiles: { "card-1": [chip] },
    });

    await useShellStore.getState().sendReply("card-1");
    expect(reply).not.toHaveBeenCalled();
    expect(useShellStore.getState().replyNotices["card-1"]).toBe("file-other-mac");
    expect(useShellStore.getState().replyFiles["card-1"]).toEqual([chip]);

    await useShellStore
      .getState()
      .actOnCard("card-1", "go", "chrome", undefined, async () => undefined);
    expect(act).not.toHaveBeenCalled();
    expect(useShellStore.getState().replyNotices["card-1"]).toBe("file-other-mac");
    expect(useShellStore.getState().replyFiles["card-1"]).toEqual([chip]);
  });
});
