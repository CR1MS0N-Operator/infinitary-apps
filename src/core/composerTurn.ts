import { randomUUID } from "node:crypto";
import type { InvokeRequest } from "@shared/ipc";
import { type FileReferenceComputer, keepFiles } from "./attachments";
import { type MessageFile, withKeptFiles, withPastedFiles } from "./overflow";

/** The view's actual new input, before attachment decoration; internal replays do not use this boundary. */
export function prepareComposerTurn(
  turn: InvokeRequest<"inf:converse">[0],
  sourceComputer?: FileReferenceComputer,
) {
  const input: Exclude<typeof turn, string> = typeof turn === "string" ? { text: turn } : turn;
  const messageFiles: MessageFile[] = [];
  let text = withPastedFiles(input.text ?? "", input.files, messageFiles, "firstmate");
  if (input.attachedFiles?.length) {
    const kept = keepFiles(randomUUID(), input.attachedFiles, sourceComputer);
    messageFiles.push(...kept);
    text = withKeptFiles(text, kept, "firstmate");
  }
  const captainText = (input.text ?? "").trim();
  return {
    ...input,
    text,
    captainText,
    // A cut file's preview and hint (or attached file lines) are the first mate's alone:
    // every view reads the captain's own words (`askReceipt`).
    ...(messageFiles.length ? { receipt: captainText } : {}),
    messageFiles,
  };
}
