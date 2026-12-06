import {
  ATTACHMENT_HEAD_BYTES,
  ATTACHMENT_MAX_BYTES,
  type AttachedFile,
  CHOSEN_FILES_MAX,
  type ChosenFile,
  classifyHead,
  type DroppedPath,
  decodeText,
  hasControlChars,
  REFERENCED_FILE_MAX_BYTES,
  safeDisplayName,
  sniffImageType,
} from "@shared/attachments";
import { type ComposerNotice, FILE_WORDS } from "@shared/composer";
import * as m from "@shared/i18n/messages.generated";
import { MESSAGE_FILES_MAX_BYTES } from "@shared/pictureSets";
import { create } from "zustand";
import type { ImageAttachment } from "../design/core/ComposerField";
import { isCardOverlayPage } from "../overlay/overlayPage";

/**
 * Files given to an input (`docs/composer.md`, "Files"): the one path a
 * dropped File and a picked file both take, for the main input and a card's
 * reply alike.
 *
 * A supported file - a picture, strict UTF-8 text up to 5 MB, or any other
 * file up to 25 MB together - becomes a chip in the draft it was given to
 * (on the home computer, and on a view once its home lists `message-any-files`).
 * Non-picture files over 25 MB up to 1 GB (and files that overflow the 25 MB
 * kept-file budget) become reference chips that stay on their computer with
 * nothing copied at send, on the home computer and on any paired work computer
 * whose home lists `message-file-references`. On a view-only computer a file
 * over 25 MB or past the 25 MB budget gets `files-budget`, and an older home
 * keeps `file-other-mac`. Work is bound to a destination key, not to whichever
 * input is on screen when it finishes.
 */

/** The main input's destination key; a card reply's is its card id, a Crewmate tab box's its page queue. */
export const MAIN_FILES_KEY = "main";

/** One file's outcome, before it touches a draft. */
export type IntakeResult =
  | { kind: "image"; item: ImageAttachment }
  | { kind: "text"; text: string; name: string }
  /** Non-text file, or text over 5 MB / not strict UTF-8, up to 25 MB: kept as a file chip. */
  | { kind: "file"; item: AttachedFile }
  /** Non-picture file over 25 MB up to 1 GB: stays on its computer and is copied later by reference. */
  | { kind: "reference"; item: AttachedFile }
  /** Neither a picture nor text: its path on this Mac, or null when it has no place on disk. */
  | { kind: "unsupported"; path: string | null }
  | { kind: "folder"; path: string }
  | { kind: "notice"; notice: ComposerNotice };

/** Where a file's outcome lands: one draft, named by key, applied through the store. */
export type FileDestination = {
  /** "main", a card's id, or a running page's own queue for a Crewmate tab box. */
  key: string;
  /** Whether the input takes files now (not gated, not sending). */
  accepts: () => boolean;
  /** Whether a path on this Mac means anything where its words go: not on another Mac. */
  takesPaths: () => boolean;
  /** Whether this destination accepts non-text / >5 MB file chips (home, or a view whose home lists `message-any-files`). */
  takesFiles?: () => boolean;
  /** Whether this destination accepts >25 MB file references up to 1 GB (home, or work+view with message-file-references). */
  takesReferences?: () => boolean;
  applyImages: (items: ImageAttachment[]) => void;
  applyText: (text: string, name: string) => void;
  applyFiles?: (items: AttachedFile[]) => AttachedFile[];
  notice: (notice: ComposerNotice) => void;
  insertPaths: (paths: string[]) => void;
  /**
   * Offers a dropped folder as a project (docs/composer.md, "Files"): the
   * main input on the first mate's own computer only. Without it, a folder
   * is refused with a notice.
   */
  addFolder?: (path: string) => void;
};

type Host = {
  dropped: (file: File) => Promise<DroppedPath>;
  choose: () => Promise<ChosenFile[] | null>;
};

const noticeFor = (kind: "folder" | "shortcut" | "other"): ComposerNotice =>
  kind === "folder" ? "file-folder" : kind === "shortcut" ? "file-shortcut" : "file-unreadable";

/** Base64 of bytes without a FileReader, in blocks the string builder can take. */
function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

let pictureCounter = 0;

/** A picture's chip and send payload from its verified bytes. */
function pictureOf(
  bytes: Uint8Array,
  name: string,
  mimeType: NonNullable<ReturnType<typeof sniffImageType>>,
): IntakeResult {
  const data = base64Of(bytes);
  return {
    kind: "image",
    item: {
      id: `picture-${++pictureCounter}-${Math.random().toString(36).slice(2)}`,
      preview: `data:${mimeType};base64,${data}`,
      name,
      mimeType,
      data,
    },
  };
}

let fileCounter = 0;

/** A non-text or >5 MB file chip and send payload from its bytes. */
function attachedFileOf(bytes: Uint8Array, name: string, path?: string): IntakeResult {
  return {
    kind: "file",
    item: {
      id: `attached-file-${++fileCounter}-${Math.random().toString(36).slice(2)}`,
      name,
      bytes: bytes.length,
      data: base64Of(bytes),
      ...(path ? { path } : {}),
    },
  };
}

/** A >25 MB (up to 1 GB) file chip that stays on its computer with nothing copied at send. */
function referencedFileOf(name: string, path: string, bytes: number, sha256: string): IntakeResult {
  return {
    kind: "reference",
    item: {
      id: `attached-file-${++fileCounter}-${Math.random().toString(36).slice(2)}`,
      name,
      bytes,
      data: "",
      path,
      reference: true,
      sha256,
    },
  };
}

/** Computes lowercase hex SHA-256 of base64-encoded bytes in the renderer (for <=25 MB budget overflow -> reference). */
async function sha256OfBase64(data: string): Promise<string | undefined> {
  try {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}

/**
 * What a dropped File is. Classified from its leading bytes through the
 * browser's own File reads; pictures up to 5 MB become picture chips, strict
 * UTF-8 text up to 5 MB becomes text chips with preview, and any other file
 * (including text over 5 MB or non-UTF-8) up to 25 MB becomes a file chip.
 */
export async function readDroppedFile(
  file: File,
  host: Pick<Host, "dropped">,
): Promise<IntakeResult> {
  const name = safeDisplayName(file.name);
  let place: DroppedPath;
  try {
    place = await host.dropped(file);
  } catch {
    place = { kind: "no-path" };
  }
  if (place.kind === "folder" && place.path) return { kind: "folder", path: place.path };
  if (place.kind === "folder" || place.kind === "shortcut" || place.kind === "other") {
    return { kind: "notice", notice: noticeFor(place.kind) };
  }
  let head: Uint8Array;
  try {
    head = new Uint8Array(await file.slice(0, ATTACHMENT_HEAD_BYTES).arrayBuffer());
  } catch {
    return { kind: "notice", notice: "file-unreadable" };
  }
  const kind = classifyHead(head, file.size);
  if (kind.kind === "image" && file.size > ATTACHMENT_MAX_BYTES) {
    return { kind: "notice", notice: "picture-too-big" };
  }
  if (kind.kind !== "image" && file.size > REFERENCED_FILE_MAX_BYTES) {
    return { kind: "notice", notice: "file-over-1gb" };
  }
  const maxBytes = kind.kind === "image" ? ATTACHMENT_MAX_BYTES : MESSAGE_FILES_MAX_BYTES;
  if (file.size > maxBytes) {
    if (place.kind !== "regular") return { kind: "unsupported", path: null };
    if (!place.sha256 || hasControlChars(place.path)) {
      return { kind: "notice", notice: "file-unreadable" };
    }
    return referencedFileOf(name, place.path, place.bytes ?? file.size, place.sha256);
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return { kind: "notice", notice: "file-unreadable" };
  }
  if (kind.kind === "image") {
    const mimeType = sniffImageType(bytes);
    return mimeType
      ? pictureOf(bytes, name, mimeType)
      : { kind: "notice", notice: "file-unreadable" };
  }
  if (kind.kind === "text" && file.size <= ATTACHMENT_MAX_BYTES) {
    const text = decodeText(bytes);
    if (text !== undefined) return { kind: "text", text, name };
  }
  return attachedFileOf(bytes, name, place.kind === "regular" ? place.path : undefined);
}

/** What a file the picker brought back is: the host already read it as far as its class allows. */
export async function readChosenFile(chosen: ChosenFile): Promise<IntakeResult> {
  switch (chosen.kind) {
    case "image":
      return pictureOf(chosen.data, chosen.name, chosen.mimeType);
    case "text": {
      const text = decodeText(chosen.data);
      return text === undefined
        ? attachedFileOf(chosen.data, chosen.name)
        : { kind: "text", text, name: chosen.name };
    }
    case "file":
      return attachedFileOf(chosen.data, chosen.name, chosen.path);
    case "reference":
      if (hasControlChars(chosen.path)) return { kind: "notice", notice: "file-unreadable" };
      return referencedFileOf(chosen.name, chosen.path, chosen.bytes, chosen.sha256);
    case "over-limit":
      return { kind: "notice", notice: "file-over-1gb" };
    case "unsupported":
      return { kind: "unsupported", path: chosen.path };
    case "too-big":
      return { kind: "notice", notice: "picture-too-big" };
    case "folder":
      return { kind: "notice", notice: "file-folder" };
    case "shortcut":
      return { kind: "notice", notice: "file-shortcut" };
    case "unreadable":
      return { kind: "notice", notice: "file-unreadable" };
  }
}

export type PendingFile = { id: string; name: string };

type IntakeState = {
  /** Files being prepared, by destination key, in selection order. */
  pending: Record<string, PendingFile[]>;
  /** What a screen reader is told about each destination's files. */
  status: Record<string, string>;
};

export const useIntakeStore = create<IntakeState>()(() => ({ pending: {}, status: {} }));

const cancelled = new Set<string>();
let counter = 0;

function setPending(key: string, update: (held: PendingFile[]) => PendingFile[]) {
  useIntakeStore.setState((s) => {
    const next = update(s.pending[key] ?? []);
    const pending = { ...s.pending };
    if (next.length === 0) delete pending[key];
    else pending[key] = next;
    return { pending };
  });
}

function say(key: string, text: string) {
  useIntakeStore.setState((s) => ({ status: { ...s.status, [key]: text } }));
}

/** Stops preparing one file: whatever it would have added is dropped. */
export function cancelPending(key: string, id: string): void {
  cancelled.add(id);
  const name = useIntakeStore.getState().pending[key]?.find((file) => file.id === id)?.name;
  setPending(key, (held) => held.filter((file) => file.id !== id));
  if (name) say(key, m.attachCancelled({ name }));
}

export function isPreparing(key: string): boolean {
  return (useIntakeStore.getState().pending[key]?.length ?? 0) > 0;
}

/** Resolves once nothing is being prepared for this destination (a voice send waits on it). */
export function whenPrepared(key: string): Promise<void> {
  if (!isPreparing(key)) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = useIntakeStore.subscribe(() => {
      if (isPreparing(key)) return;
      stop();
      resolve();
    });
  });
}

async function run(
  dest: FileDestination,
  entries: { name: string; read: () => Promise<IntakeResult> }[],
): Promise<void> {
  const tagged = entries.slice(0, CHOSEN_FILES_MAX).map((entry) => ({
    ...entry,
    id: `file-${++counter}`,
  }));
  if (tagged.length === 0) return;
  setPending(dest.key, (held) => [...held, ...tagged.map(({ id, name }) => ({ id, name }))]);
  const paths: string[] = [];
  const added: string[] = [];
  // In selection order: each file is read, then applied, before the next, so
  // slots go to files in the order they were given.
  for (const entry of tagged) {
    const result = await entry
      .read()
      .catch((): IntakeResult => ({ kind: "notice", notice: "file-unreadable" }));
    if (cancelled.delete(entry.id)) continue;
    // An input that no longer takes files (its card closed, its send under
    // way) never has a late result land in a message it was not for.
    if (!dest.accepts()) {
      setPending(dest.key, (held) => held.filter((file) => file.id !== entry.id));
      continue;
    }
    try {
      switch (result.kind) {
        case "image":
          dest.applyImages([result.item]);
          added.push(FILE_WORDS.readyAnnounce(entry.name));
          break;
        case "text":
          dest.applyText(result.text, result.name);
          added.push(FILE_WORDS.readyAnnounce(entry.name));
          break;
        case "file": {
          const takesFiles = dest.takesFiles ? dest.takesFiles() : dest.takesPaths();
          const takesRefs = dest.takesReferences ? dest.takesReferences() : dest.takesPaths();
          if (!takesFiles || !dest.applyFiles) {
            dest.notice("file-other-mac");
          } else {
            const returned = dest.applyFiles([result.item]);
            const overflow = Array.isArray(returned) ? returned : [];
            if (overflow.length === 0) {
              added.push(FILE_WORDS.readyAnnounce(entry.name));
            } else {
              for (const item of overflow) {
                if (takesRefs && item.path) {
                  if (hasControlChars(item.path)) {
                    dest.notice("file-unreadable");
                    continue;
                  }
                  const sha256 = await sha256OfBase64(item.data);
                  if (cancelled.has(entry.id) || !dest.accepts()) break;
                  if (sha256) {
                    dest.applyFiles([{ ...item, data: "", reference: true, sha256 }]);
                    added.push(FILE_WORDS.readyAnnounce(entry.name));
                    continue;
                  }
                }
                if (!dest.takesPaths()) dest.notice("files-budget");
                else if (!item.path) dest.notice("file-not-local");
                else paths.push(item.path);
              }
            }
          }
          break;
        }
        case "reference": {
          const takesRefs = dest.takesReferences ? dest.takesReferences() : dest.takesPaths();
          if (!takesRefs || !dest.applyFiles) {
            const takesFiles = dest.takesFiles ? dest.takesFiles() : dest.takesPaths();
            dest.notice(takesFiles ? "files-budget" : "file-other-mac");
          } else {
            dest.applyFiles([result.item]);
            added.push(FILE_WORDS.readyAnnounce(entry.name));
          }
          break;
        }
        case "unsupported": {
          const takesFiles = dest.takesFiles ? dest.takesFiles() : dest.takesPaths();
          if (!dest.takesPaths()) dest.notice(takesFiles ? "files-budget" : "file-other-mac");
          else if (result.path === null) dest.notice("file-not-local");
          else paths.push(result.path);
          break;
        }
        case "folder":
          if (dest.addFolder && dest.takesPaths()) dest.addFolder(result.path);
          else dest.notice("file-folder");
          break;
        case "notice":
          dest.notice(result.notice);
          break;
      }
    } finally {
      cancelled.delete(entry.id);
      setPending(dest.key, (held) => held.filter((file) => file.id !== entry.id));
    }
  }
  if (paths.length > 0) {
    dest.insertPaths(paths);
    added.push(FILE_WORDS.pathsAnnounce(paths.length));
  }
  if (added.length > 0) say(dest.key, added.join(". "));
}

/** Files dropped on an input. A destination that takes none leaves them untouched. */
export async function giveFiles(
  dest: FileDestination,
  files: readonly File[],
  host: Pick<Host, "dropped">,
): Promise<void> {
  if (!dest.accepts()) return;
  await run(
    dest,
    files.map((file) => ({
      name: safeDisplayName(file.name),
      read: () => readDroppedFile(file, host),
    })),
  );
}

/** Files chosen in the system picker: cancelling changes nothing. */
export async function pickFiles(dest: FileDestination, host: Pick<Host, "choose">): Promise<void> {
  if (!dest.accepts()) return;
  // A system picker on the card overlay's panel would take the keys and send the panel away
  // under it (docs/card-overlay.md), so files are chosen in the window; a drop still works.
  if (isCardOverlayPage()) {
    say(dest.key, m.cardOverlayOpensWindow());
    return;
  }
  const chosen = await host.choose().catch(() => null);
  if (!chosen || chosen.length === 0 || !dest.accepts()) return;
  await run(
    dest,
    chosen.map((file) => ({ name: file.name, read: () => readChosenFile(file) })),
  );
}
