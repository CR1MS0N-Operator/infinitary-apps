import { createHash } from "node:crypto";
import {
  ATTACHMENT_MAX_BYTES,
  type AttachedFile,
  type ChosenFile,
  type DroppedPath,
} from "@shared/attachments";
import type { ComposerNotice } from "@shared/composer";
import { MESSAGE_FILES_MAX_BYTES } from "@shared/pictureSets";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ImageAttachment } from "../design/core/ComposerField";
import {
  cancelPending,
  type FileDestination,
  giveFiles,
  isPreparing,
  pickFiles,
  readDroppedFile,
  useIntakeStore,
  whenPrepared,
} from "./intake";

/** Real picture bytes: the intake reads a picture by its content, never its name. */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const JPEG_BASE64 =
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

const png = () => Uint8Array.from(atob(PNG_BASE64), (c) => c.charCodeAt(0));
const utf8 = (text: string) => new TextEncoder().encode(text);
const pdfBytes = () =>
  Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x00, 0xff, 0xfe]);

function file(name: string, content: Uint8Array | string, type = ""): File {
  return new File([typeof content === "string" ? utf8(content) : (content as BlobPart)], name, {
    type,
  });
}

function hostOf(places: Record<string, DroppedPath>, delay?: () => Promise<void>) {
  return {
    dropped: async (f: File): Promise<DroppedPath> => {
      await delay?.();
      return places[f.name] ?? { kind: "no-path" };
    },
    choose: async (): Promise<ChosenFile[] | null> => null,
  };
}

function destination(over: Partial<FileDestination> = {}) {
  const log = {
    images: [] as ImageAttachment[],
    texts: [] as Array<{ text: string; name: string }>,
    files: [] as AttachedFile[],
    notices: [] as ComposerNotice[],
    paths: [] as string[][],
  };
  const dest: FileDestination = {
    key: "main",
    accepts: () => true,
    takesPaths: () => true,
    takesFiles: () => true,
    applyImages: (items) => log.images.push(...items),
    applyText: (text, name) => log.texts.push({ text, name }),
    applyFiles: (items) => {
      log.files.push(...items);
      return [];
    },
    notice: (notice) => log.notices.push(notice),
    insertPaths: (paths) => log.paths.push(paths),
    ...over,
  };
  return { dest, log };
}

beforeEach(() => {
  useIntakeStore.setState({ pending: {}, status: {} });
});

describe("a dropped file, by what it is", () => {
  it("makes a picture a chip, from its bytes and not its name or type", async () => {
    const host = hostOf({});
    const result = await readDroppedFile(file("shot.txt", png(), "text/plain"), host);
    expect(result).toMatchObject({
      kind: "image",
      item: { name: "shot.txt", mimeType: "image/png", data: PNG_BASE64 },
    });
  });

  it("keeps a text file's every byte: BOM, CRLF, Unicode, 78,438 characters of it", async () => {
    const text = `﻿${"naïve ✓ — résumé\r\n".repeat(4_600)}`.slice(0, 78_438);
    expect(text.length).toBe(78_438);
    const result = await readDroppedFile(file("big.csv", text), hostOf({}));
    if (result.kind !== "text") throw new Error(`not text: ${result.kind}`);
    expect(Buffer.from(utf8(result.text)).equals(Buffer.from(utf8(text)))).toBe(true);
    expect(result.name).toBe("big.csv");
  });

  it("lets an empty text file attach by name", async () => {
    expect(await readDroppedFile(file("empty.txt", ""), hostOf({}))).toEqual({
      kind: "text",
      text: "",
      name: "empty.txt",
    });
  });

  it("turns a PDF or archive up to 25 MB into a file chip, never typing its path", async () => {
    const path = "/Users/me/My Documents/rapport été 2.pdf";
    const host = hostOf({ "rapport été 2.pdf": { kind: "regular", path } });
    const pdfResult = await readDroppedFile(file("rapport été 2.pdf", pdfBytes()), host);
    expect(pdfResult).toMatchObject({
      kind: "file",
      item: { name: "rapport été 2.pdf", bytes: pdfBytes().length },
    });
    const zip = Uint8Array.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0xff]);
    const zipHost = hostOf({ "a.zip": { kind: "regular", path: "/tmp/a.zip" } });
    expect(await readDroppedFile(file("a.zip", zip), zipHost)).toMatchObject({
      kind: "file",
      item: { name: "a.zip", bytes: zip.length },
    });
  });

  it("turns a generated non-text file with no path on disk into a file chip too", async () => {
    const { dest, log } = destination();
    await giveFiles(dest, [file("clip.pdf", pdfBytes())], hostOf({}));
    expect(log.files.map((f) => f.name)).toEqual(["clip.pdf"]);
    expect(log.notices).toEqual([]);
    expect(log.paths).toEqual([]);
  });

  it("refuses a folder, a shortcut and an oddity by their own words", async () => {
    const places: Record<string, DroppedPath> = {
      dir: { kind: "folder" },
      link: { kind: "shortcut" },
      pipe: { kind: "other" },
    };
    const host = hostOf(places);
    expect(await readDroppedFile(file("dir", ""), host)).toMatchObject({ notice: "file-folder" });
    expect(await readDroppedFile(file("link", "x"), host)).toMatchObject({
      notice: "file-shortcut",
    });
    expect(await readDroppedFile(file("pipe", "x"), host)).toMatchObject({
      notice: "file-unreadable",
    });
  });

  it("turns text over 5 MB (up to 25 MB) into a file chip, refuses pictures over 5 MB, and turns files over 25 MB up to 1 GB into reference chips", async () => {
    const sha256 = "b".repeat(64);
    const host = hostOf({
      "big.txt": { kind: "regular", path: "/tmp/big.txt" },
      "big.png": { kind: "regular", path: "/tmp/big.png" },
      "huge.bin": {
        kind: "regular",
        path: "/tmp/huge.bin",
        bytes: MESSAGE_FILES_MAX_BYTES + 1,
        sha256,
      },
    });
    const text = new Uint8Array(ATTACHMENT_MAX_BYTES + 1).fill(0x61);
    expect(await readDroppedFile(file("big.txt", text), host)).toMatchObject({
      kind: "file",
      item: { name: "big.txt", bytes: ATTACHMENT_MAX_BYTES + 1 },
    });
    const big = new Uint8Array(ATTACHMENT_MAX_BYTES + 1);
    big.set(png());
    expect(await readDroppedFile(file("big.png", big), host)).toEqual({
      kind: "notice",
      notice: "picture-too-big",
    });
    const huge = new Uint8Array(MESSAGE_FILES_MAX_BYTES + 1);
    expect(await readDroppedFile(file("huge.bin", huge), host)).toMatchObject({
      kind: "reference",
      item: {
        name: "huge.bin",
        bytes: MESSAGE_FILES_MAX_BYTES + 1,
        data: "",
        path: "/tmp/huge.bin",
        reference: true,
        sha256,
      },
    });
    // A generated >25 MB file with no place on disk returns unsupported with path null
    // (which run() maps to file-not-local on home, files-budget on a view, file-other-mac on an older home).
    expect(await readDroppedFile(file("virtual.bin", huge), hostOf({}))).toEqual({
      kind: "unsupported",
      path: null,
    });
    // A file over 1 GB is refused with file-over-1gb.
    const over1gb = {
      name: "giant.bin",
      size: 1024 * 1024 * 1024 + 1,
      slice: () => new Blob([new Uint8Array([0, 1, 2, 3])]),
    } as unknown as File;
    expect(
      await readDroppedFile(
        over1gb,
        hostOf({ "giant.bin": { kind: "regular", path: "/tmp/giant.bin" } }),
      ),
    ).toEqual({
      kind: "notice",
      notice: "file-over-1gb",
    });
  });

  it("treats text that turns binary after its head as a file chip", async () => {
    const body = new Uint8Array(20_000).fill(0x61);
    body[15_000] = 0xff;
    const host = hostOf({ "late.dat": { kind: "regular", path: "/tmp/late.dat" } });
    expect(await readDroppedFile(file("late.dat", body), host)).toMatchObject({
      kind: "file",
      item: { name: "late.dat", bytes: 20_000 },
    });
  });
});

describe("giving a batch to an input", () => {
  it("applies a mixed batch in selection order: picture, text and file chips, never paths", async () => {
    const { dest, log } = destination();
    const host = hostOf({
      "a.pdf": { kind: "regular", path: "/Users/me/a b/a.pdf" },
      "b.docx": { kind: "regular", path: "/Users/me/b.docx" },
    });
    await giveFiles(
      dest,
      [
        file("a.pdf", pdfBytes()),
        file("shot.png", png()),
        file("b.docx", pdfBytes()),
        file("n.txt", "hi\r\n"),
      ],
      host,
    );
    expect(log.images.map((i) => i.name)).toEqual(["shot.png"]);
    expect(log.texts).toEqual([{ text: "hi\r\n", name: "n.txt" }]);
    expect(log.files.map((f) => f.name)).toEqual(["a.pdf", "b.docx"]);
    expect(log.paths).toEqual([]);
    expect(isPreparing("main")).toBe(false);
    expect(useIntakeStore.getState().status.main).toContain("shot.png ready");
    expect(useIntakeStore.getState().status.main).toContain("a.pdf ready");
  });

  it("on an app controlling another Mac, sends pictures and text on and refuses the rest by one notice, never as a path", async () => {
    const { dest, log } = destination({ takesPaths: () => false, takesFiles: () => false });
    const host = hostOf({ "a.pdf": { kind: "regular", path: "/Users/me/a.pdf" } });
    await giveFiles(
      dest,
      [
        file("a.pdf", pdfBytes()),
        file("shot.png", png()),
        file("clip.zip", Uint8Array.from([0x50, 0x4b, 3, 4, 0, 0xff])),
        file("n.txt", "hi\n"),
      ],
      host,
    );
    expect(log.images.map((i) => i.name)).toEqual(["shot.png"]);
    expect(log.texts).toEqual([{ text: "hi\n", name: "n.txt" }]);
    // The PDF with a place on this Mac and the generated archive with none are refused alike.
    expect(log.notices).toEqual(["file-other-mac", "file-other-mac"]);
    expect(log.paths).toEqual([]);
    expect(useIntakeStore.getState().status.main).toContain("shot.png ready");
    expect(useIntakeStore.getState().status.main).not.toContain("file path");
    const odd = destination({ takesPaths: () => false });
    await giveFiles(odd.dest, [file("dir", "")], hostOf({ dir: { kind: "folder" } }));
    expect(odd.log.notices).toEqual(["file-folder"]);
  });

  // INF-8893 part 2: on a view whose home lists `message-any-files`, files up to 25 MB become
  // chips as on the home computer, while files over 25 MB or past the 25 MB budget are refused
  // with `files-budget` (naming 25 MB) and never typed as paths.
  it("on a view whose home lists message-any-files, attaches files up to 25 MB and refuses larger or over-budget ones with files-budget", async () => {
    const { dest, log } = destination({
      takesPaths: () => false,
      takesFiles: () => true,
      applyFiles: (items) => {
        // Keep the first file; overflow any later file to simulate a full 25 MB budget.
        if (log.files.length === 0) {
          log.files.push(...items);
          return [];
        }
        return items;
      },
    });
    const hugeBytes = new Uint8Array(MESSAGE_FILES_MAX_BYTES + 1);
    const hugeSha = createHash("sha256").update(hugeBytes).digest("hex");
    const host = hostOf({
      "a.pdf": { kind: "regular", path: "/Users/me/a.pdf" },
      "b.pdf": { kind: "regular", path: "/Users/me/b.pdf" },
      "huge.bin": {
        kind: "regular",
        path: "/Users/me/huge.bin",
        bytes: hugeBytes.length,
        sha256: hugeSha,
      },
    });
    await giveFiles(
      dest,
      [file("a.pdf", pdfBytes()), file("b.pdf", pdfBytes()), file("huge.bin", hugeBytes)],
      host,
    );
    expect(log.files.map((f) => f.name)).toEqual(["a.pdf"]);
    expect(log.notices).toEqual(["files-budget", "files-budget"]);
    expect(log.paths).toEqual([]);
  });

  // docs/composer.md, "Files": a folder dropped on the main input of the
  // first mate's own computer offers itself as a project; anywhere else it
  // keeps its notice.
  it("offers a dropped folder as a project only where the input adds folders and takes paths", async () => {
    const host = hostOf({ meter: { kind: "folder", path: "/Users/me/github/octo/meter" } });
    const offered: string[] = [];
    const main = destination({ addFolder: (path) => offered.push(path) });
    await giveFiles(main.dest, [file("meter", "")], host);
    expect(offered).toEqual(["/Users/me/github/octo/meter"]);
    expect(main.log.notices).toEqual([]);
    expect(main.log.paths).toEqual([]);
    const reply = destination({ key: "card-1" });
    await giveFiles(reply.dest, [file("meter", "")], host);
    expect(reply.log.notices).toEqual(["file-folder"]);
    const view = destination({ takesPaths: () => false, addFolder: (path) => offered.push(path) });
    await giveFiles(view.dest, [file("meter", "")], host);
    expect(view.log.notices).toEqual(["file-folder"]);
    expect(offered).toEqual(["/Users/me/github/octo/meter"]);
  });

  it("leaves everything alone when the input takes no files", async () => {
    const { dest, log } = destination({ accepts: () => false });
    await giveFiles(dest, [file("n.txt", "hi")], hostOf({}));
    expect(log).toEqual({ images: [], texts: [], files: [], notices: [], paths: [] });
  });

  it("prepares in view, lets a file be cancelled, and holds a send until the rest is ready", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { dest, log } = destination();
    const done = giveFiles(
      dest,
      [file("keep.txt", "keep"), file("drop.txt", "drop")],
      hostOf({}, () => gate),
    );
    await Promise.resolve();
    expect(useIntakeStore.getState().pending.main?.map((f) => f.name)).toEqual([
      "keep.txt",
      "drop.txt",
    ]);
    const waiting = whenPrepared("main");
    let ready = false;
    void waiting.then(() => {
      ready = true;
    });
    const second = useIntakeStore.getState().pending.main?.[1];
    if (!second) throw new Error("no second file");
    cancelPending("main", second.id);
    release();
    await done;
    await waiting;
    expect(ready).toBe(true);
    expect(log.texts).toEqual([{ text: "keep", name: "keep.txt" }]);
  });

  it("drops a late result once the input stopped taking files, never landing it in another message", async () => {
    let open = true;
    const { dest, log } = destination({ accepts: () => open });
    const host = hostOf({}, async () => {
      open = false;
    });
    await giveFiles(dest, [file("n.txt", "late")], host);
    expect(log.texts).toEqual([]);
    expect(isPreparing("main")).toBe(false);
  });

  it("keeps each input's files separate by key", async () => {
    const main = destination();
    const reply = destination({ key: "card-1" });
    await giveFiles(reply.dest, [file("r.txt", "reply")], hostOf({}));
    expect(reply.log.texts).toHaveLength(1);
    expect(main.log.texts).toHaveLength(0);
    expect(useIntakeStore.getState().status["card-1"]).toContain("r.txt ready");
  });
});

describe("choosing files in the picker", () => {
  it("changes nothing when cancelled", async () => {
    const { dest, log } = destination();
    await pickFiles(dest, { choose: async () => null });
    expect(log).toEqual({ images: [], texts: [], files: [], notices: [], paths: [] });
  });

  it("follows the same rule: chips for pictures, text and files, errors by name", async () => {
    const { dest, log } = destination();
    await pickFiles(dest, {
      choose: async () => [
        {
          kind: "image",
          name: "a.jpg",
          mimeType: "image/jpeg",
          data: Uint8Array.from(atob(JPEG_BASE64), (c) => c.charCodeAt(0)),
        },
        { kind: "text", name: "log.txt", data: utf8("﻿line\r\n") },
        { kind: "file", name: "Q3 plan.xlsx", data: pdfBytes(), path: "/tmp/Q3 plan.xlsx" },
        { kind: "unsupported", name: "huge.bin", path: "/tmp/huge.bin" },
        { kind: "folder", name: "stuff" },
      ],
    });
    expect(log.images.map((i) => i.mimeType)).toEqual(["image/jpeg"]);
    expect(log.texts).toEqual([{ text: "﻿line\r\n", name: "log.txt" }]);
    expect(log.files.map((f) => f.name)).toEqual(["Q3 plan.xlsx"]);
    expect(log.paths).toEqual([["/tmp/huge.bin"]]);
    expect(log.notices).toEqual(["file-folder"]);
  });

  it("turns a file that does not fit what is left of the 25 MB budget into a reference chip when it has a local path", async () => {
    const kept: AttachedFile[] = [];
    const { dest, log } = destination({
      applyFiles: (items) => {
        const refs = items.filter((item) => item.reference);
        kept.push(...refs);
        return items.filter((item) => !item.reference);
      },
    });
    const host = hostOf({
      "second.pdf": { kind: "regular", path: "/Users/me/second.pdf" },
    });
    await giveFiles(dest, [file("second.pdf", pdfBytes())], host);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({
      name: "second.pdf",
      data: "",
      path: "/Users/me/second.pdf",
      reference: true,
    });
    expect(kept[0]?.sha256).toBe(createHash("sha256").update(pdfBytes()).digest("hex"));
    expect(log.paths).toEqual([]);
    expect(log.notices).toEqual([]);
  });

  it("keeps pending live across the overflow digest and drops the reference if accepts() flips or pending is cancelled", async () => {
    const digestBytes = createHash("sha256").update(pdfBytes()).digest();
    const host = hostOf({
      "second.pdf": { kind: "regular", path: "/Users/me/second.pdf" },
    });

    // Case 1: dest.accepts() flips false while the overflow digest is in flight.
    let resolveDigest1!: (value: ArrayBuffer) => void;
    const digestSpy1 = vi.spyOn(globalThis.crypto.subtle, "digest").mockImplementationOnce(
      () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveDigest1 = resolve;
        }),
    );
    let accepting = true;
    const kept1: AttachedFile[] = [];
    const d1 = destination({
      accepts: () => accepting,
      applyFiles: (items) => {
        const refs = items.filter((item) => item.reference);
        kept1.push(...refs);
        return items.filter((item) => !item.reference);
      },
    });
    const run1 = giveFiles(d1.dest, [file("second.pdf", pdfBytes())], host);
    await vi.waitFor(() => expect(digestSpy1).toHaveBeenCalledTimes(1));
    expect(isPreparing(d1.dest.key)).toBe(true);
    accepting = false;
    resolveDigest1(
      digestBytes.buffer.slice(
        digestBytes.byteOffset,
        digestBytes.byteOffset + digestBytes.byteLength,
      ),
    );
    await run1;
    expect(kept1).toEqual([]);
    expect(isPreparing(d1.dest.key)).toBe(false);
    digestSpy1.mockRestore();

    // Case 2: pending entry is cancelled while the overflow digest is in flight.
    let resolveDigest2!: (value: ArrayBuffer) => void;
    const digestSpy2 = vi.spyOn(globalThis.crypto.subtle, "digest").mockImplementationOnce(
      () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveDigest2 = resolve;
        }),
    );
    const kept2: AttachedFile[] = [];
    const d2 = destination({
      applyFiles: (items) => {
        const refs = items.filter((item) => item.reference);
        kept2.push(...refs);
        return items.filter((item) => !item.reference);
      },
    });
    const run2 = giveFiles(d2.dest, [file("second.pdf", pdfBytes())], host);
    await vi.waitFor(() => expect(digestSpy2).toHaveBeenCalledTimes(1));
    expect(isPreparing(d2.dest.key)).toBe(true);
    const pendingId = useIntakeStore.getState().pending[d2.dest.key]?.[0]?.id;
    expect(pendingId).toBeTruthy();
    cancelPending(d2.dest.key, pendingId as string);
    resolveDigest2(
      digestBytes.buffer.slice(
        digestBytes.byteOffset,
        digestBytes.byteOffset + digestBytes.byteLength,
      ),
    );
    await run2;
    expect(kept2).toEqual([]);
    expect(isPreparing(d2.dest.key)).toBe(false);
    digestSpy2.mockRestore();
  });

  it("refuses a reference chip with file-unreadable when the path contains a control character", async () => {
    const kept: AttachedFile[] = [];
    const { dest, log } = destination({
      applyFiles: (items) => {
        const refs = items.filter((item) => item.reference);
        kept.push(...refs);
        return items.filter((item) => !item.reference);
      },
    });
    // Overflow branch with control-char path
    await giveFiles(
      dest,
      [file("second.pdf", pdfBytes())],
      hostOf({ "second.pdf": { kind: "regular", path: "/Users/me/bad\nline.pdf" } }),
    );
    expect(kept).toEqual([]);
    expect(log.paths).toEqual([]);
    expect(log.notices).toEqual(["file-unreadable"]);

    // Chosen >25 MB reference with control-char path
    const d2 = destination();
    await pickFiles(d2.dest, {
      choose: async () => [
        {
          kind: "reference",
          name: "bad.bin",
          path: "/Users/me/bad\nline.bin",
          bytes: 30 * 1024 * 1024,
          sha256: "a".repeat(64),
        },
      ],
    });
    expect(d2.log.files).toEqual([]);
    expect(d2.log.notices).toEqual(["file-unreadable"]);
  });

  it("allows >25 MB reference chips on a view that runs work when its home supports them, and refuses on view-only", async () => {
    const sha256 = "c".repeat(64);
    const workView = destination({
      takesPaths: () => false,
      takesFiles: () => false,
      takesReferences: () => true,
    });
    await pickFiles(workView.dest, {
      choose: async () => [
        {
          kind: "reference",
          name: "export.tar",
          path: "/Users/work/export.tar",
          bytes: 40 * 1024 * 1024,
          sha256,
        },
        { kind: "over-limit", name: "too-big.iso" },
      ],
    });
    expect(workView.log.files).toMatchObject([
      {
        name: "export.tar",
        bytes: 40 * 1024 * 1024,
        data: "",
        path: "/Users/work/export.tar",
        reference: true,
        sha256,
      },
    ]);
    expect(workView.log.notices).toEqual(["file-over-1gb"]);

    const viewOnly = destination({
      takesPaths: () => false,
      takesFiles: () => false,
      takesReferences: () => false,
    });
    await pickFiles(viewOnly.dest, {
      choose: async () => [
        {
          kind: "reference",
          name: "export.tar",
          path: "/Users/view/export.tar",
          bytes: 40 * 1024 * 1024,
          sha256,
        },
      ],
    });
    expect(viewOnly.log.files).toEqual([]);
    expect(viewOnly.log.notices).toEqual(["file-other-mac"]);
  });

  it("on an app controlling another Mac, refuses a chosen file that is neither a picture nor text", async () => {
    const { dest, log } = destination({ takesPaths: () => false, takesFiles: () => false });
    await pickFiles(dest, {
      choose: async () => [
        { kind: "text", name: "log.txt", data: utf8("line\n") },
        { kind: "file", name: "Q3 plan.xlsx", data: pdfBytes() },
      ],
    });
    expect(log.texts).toEqual([{ text: "line\n", name: "log.txt" }]);
    expect(log.files).toEqual([]);
    expect(log.notices).toEqual(["file-other-mac"]);
    expect(log.paths).toEqual([]);
  });
});
