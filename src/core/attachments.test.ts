import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { ATTACHMENT_MAX_BYTES, REFERENCED_FILE_MAX_BYTES } from "@shared/attachments";
import { MESSAGE_FILES_MAX_BYTES, turnReferencedFileSchema } from "@shared/pictureSets";
import { describe, expect, it } from "vitest";
import { jpegImage, pngImage } from "../../tests/helpers/images";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import {
  AttachmentUnavailableError,
  attachmentPath,
  importChosenFile,
  initAttachmentsDir,
  inspectPath,
  keepFiles,
  keepImages,
  loadImages,
} from "./attachments";

function fresh(): string {
  const dir = scratchDir("infinitary-att-");
  initAttachmentsDir(join(dir, "attachments"));
  return dir;
}

describe("a message's own picture copies", () => {
  it("keeps verified copies privately and reads back the same bytes", () => {
    fresh();
    const id = randomUUID();
    const refs = keepImages(id, [{ ...pngImage, name: "/tmp/../Screen Shot.png" }, jpegImage]);
    expect(refs.map((ref) => [ref.name, ref.mimeType, ref.file.startsWith(`${id}/`)])).toEqual([
      ["Screen Shot.png", "image/png", true],
      ["jpg", "image/jpeg", true],
    ]);
    const file = attachmentPath(refs[0] as (typeof refs)[number]);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(join(file, "..")).mode & 0o777).toBe(0o700);
    expect(loadImages(refs)).toEqual([
      { mimeType: "image/png", data: pngImage.data },
      { mimeType: "image/jpeg", data: jpegImage.data },
    ]);
  });

  it("refuses a picture whose bytes are not the type it claims, and leaves nothing behind", () => {
    const dir = fresh();
    const id = randomUUID();
    expect(() =>
      keepImages(id, [pngImage, { mimeType: "image/png", data: jpegImage.data }]),
    ).toThrow(/do not match/);
    expect(() => statSync(join(dir, "attachments", id))).toThrow();
    expect(() => keepImages(id, [{ mimeType: "image/png", data: "" }])).toThrow();
    expect(() => keepImages("../escape", [pngImage])).toThrow(/malformed/);
  });

  it("blocks a copy that is missing, changed or forged, naming the picture", () => {
    fresh();
    const [ref] = keepImages(randomUUID(), [{ ...pngImage, name: "a.png" }]);
    if (!ref) throw new Error("no ref");
    const file = attachmentPath(ref);
    writeFileSync(file, readFileSync(file).subarray(0, 20));
    expect(() => loadImages([ref])).toThrow(AttachmentUnavailableError);
    rmSync(file);
    expect(() => loadImages([ref])).toThrow(/a\.png.*missing/);
    expect(() => attachmentPath({ file: "../../etc/passwd" })).toThrow(/outside/);
    expect(() => loadImages([{ ...ref, file: "../x.png" }])).toThrow(/outside/);
  });

  it("keeps non-text and >5 MB files privately under attachments/<messageId>/ and enforces the 25 MB budget", () => {
    fresh();
    const id = randomUUID();
    const pdf = Buffer.from("%PDF-1.7\n%binary\x00\x01\x02");
    const kept = keepFiles(id, [{ name: "/tmp/../My Report.pdf", data: pdf.toString("base64") }]);
    expect(kept).toHaveLength(1);
    const [ref] = kept;
    if (!ref) throw new Error("no ref");
    expect(ref.kind).toBe("file");
    expect(ref.name).toBe("My Report.pdf");
    expect(ref.bytes).toBe(pdf.length);
    expect(statSync(ref.path).mode & 0o777).toBe(0o600);
    expect(statSync(join(ref.path, "..")).mode & 0o777).toBe(0o700);
    expect(readFileSync(ref.path).equals(pdf)).toBe(true);

    // Budget enforcement rolls back files written in the failing call without touching pictures.
    const picId = randomUUID();
    const [pic] = keepImages(picId, [{ ...pngImage, name: "keep.png" }]);
    if (!pic) throw new Error("no pic");
    const halfPlus = Buffer.alloc(13 * 1024 * 1024, 0x42).toString("base64");
    expect(() =>
      keepFiles(picId, [
        { name: "a.bin", data: halfPlus },
        { name: "b.bin", data: halfPlus },
      ]),
    ).toThrow(/25 MB/);
    expect(loadImages([pic])).toEqual([{ mimeType: "image/png", data: pngImage.data }]);
    expect(() => keepFiles("../escape", [{ name: "a.pdf", data: pdf.toString("base64") }])).toThrow(
      /malformed/,
    );
  });
});

describe("a file the captain chose", () => {
  function write(dir: string, name: string, content: string | Uint8Array): string {
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
  }

  it("reads text whole, byte for byte, with its BOM and CRLF line endings", async () => {
    const dir = fresh();
    const text = `﻿${"héllo ✓\r\n".repeat(9_000)}`;
    const chosen = await importChosenFile(write(dir, "notes.csv", text));
    expect(chosen).toMatchObject({ kind: "text", name: "notes.csv" });
    if (chosen.kind !== "text") throw new Error("not text");
    expect(Buffer.from(chosen.data).equals(Buffer.from(text, "utf8"))).toBe(true);
    expect(await importChosenFile(write(dir, "empty.txt", ""))).toMatchObject({ kind: "text" });
  });

  it("reads a picture by its bytes whatever its name says", async () => {
    const dir = fresh();
    const path = write(dir, "photo.txt", Buffer.from(pngImage.data, "base64"));
    expect(await importChosenFile(path)).toMatchObject({ kind: "image", mimeType: "image/png" });
  });

  it("reads non-text formats up to 25 MB as kept file chips, spaces and Unicode kept", async () => {
    const dir = fresh();
    const folder = join(dir, "Mes documents été");
    mkdirSync(folder);
    const pdfBytes = Buffer.from("%PDF-1.7\n\u0000\u0001binary", "latin1");
    const pdf = write(folder, "rapport 1.pdf", pdfBytes);
    const zipBytes = Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0xff, 0xfe]);
    const zip = write(folder, "a.zip", zipBytes);
    const chosenPdf = await importChosenFile(pdf);
    expect(chosenPdf).toMatchObject({ kind: "file", name: "rapport 1.pdf" });
    if (chosenPdf.kind !== "file") throw new Error("not file");
    expect(Buffer.from(chosenPdf.data).equals(pdfBytes)).toBe(true);
    const chosenZip = await importChosenFile(zip);
    expect(chosenZip).toMatchObject({ kind: "file", name: "a.zip" });
  });

  it("returns a stream-hashed reference for a non-text file over 25 MB up to 1 GB and refuses files over 1 GB", async () => {
    const dir = fresh();
    const body = Buffer.concat([Buffer.from([0, 1, 2, 3]), Buffer.alloc(MESSAGE_FILES_MAX_BYTES)]);
    const justOver = write(dir, "over-cap.bin", body);
    const expectedSha = createHash("sha256").update(body).digest("hex");
    expect(await importChosenFile(justOver)).toEqual({
      kind: "reference",
      name: "over-cap.bin",
      path: justOver,
      bytes: body.length,
      sha256: expectedSha,
    });
    expect(await inspectPath(justOver)).toEqual({
      kind: "regular",
      path: justOver,
      bytes: body.length,
      sha256: expectedSha,
    });

    // A 3 GiB sparse file exceeds the 1 GB reference limit and is refused without reading it in full.
    const huge = write(dir, "huge.bin", Buffer.from([0, 1, 2, 3]));
    truncateSync(huge, 3 * 1024 * 1024 * 1024);
    expect(await importChosenFile(huge)).toEqual({
      kind: "over-limit",
      name: "huge.bin",
    });
  });

  it("keeps reference entries in keepFiles without writing to disk and stamps the authenticated computer", () => {
    const dir = fresh();
    const attachDir = join(dir, "attachments");
    initAttachmentsDir(attachDir);
    const id = randomUUID();
    const sha256 = "a".repeat(64);
    const refs = keepFiles(
      id,
      [
        {
          kind: "reference",
          name: "dataset.parquet",
          path: "/Users/me/data/dataset.parquet",
          bytes: 42 * 1024 * 1024,
          sha256,
        },
      ],
      { computer: "Studio Mac", computerId: "dev-studio" },
    );
    expect(refs).toEqual([
      {
        kind: "reference",
        name: "dataset.parquet",
        path: "/Users/me/data/dataset.parquet",
        bytes: 42 * 1024 * 1024,
        sha256,
        computer: "Studio Mac",
        computerId: "dev-studio",
      },
    ]);
    expect(existsSync(join(attachDir, id))).toBe(false);
    expect(() =>
      keepFiles(id, [
        {
          kind: "reference",
          name: "too-big.bin",
          path: "/tmp/too-big.bin",
          bytes: REFERENCED_FILE_MAX_BYTES + 1,
          sha256,
        },
      ]),
    ).toThrow(/1 GB/);
    expect(
      turnReferencedFileSchema.safeParse({
        kind: "reference",
        name: "bad.bin",
        path: "/tmp/evil\ninjected.bin",
        bytes: 42 * 1024 * 1024,
        sha256,
      }).success,
    ).toBe(false);
    expect(() =>
      keepFiles(id, [
        {
          kind: "reference",
          name: "bad.bin",
          path: "/tmp/evil\ninjected.bin",
          bytes: 42 * 1024 * 1024,
          sha256,
        },
      ]),
    ).toThrow(/control characters/);
  });

  it("turns text over 5 MB (up to 25 MB) into a file chip, and refuses over-cap pictures", async () => {
    const dir = fresh();
    const big = write(dir, "log.txt", "a".repeat(ATTACHMENT_MAX_BYTES + 1));
    expect(await importChosenFile(big)).toMatchObject({ kind: "file", name: "log.txt" });
    const png = Buffer.concat([
      Buffer.from(pngImage.data, "base64"),
      Buffer.alloc(ATTACHMENT_MAX_BYTES),
    ]);
    expect(await importChosenFile(write(dir, "big.png", png))).toMatchObject({
      kind: "too-big",
      name: "big.png",
    });
  });

  it("text that turns binary after its head becomes a kept file chip", async () => {
    const dir = fresh();
    const body = Buffer.concat([
      Buffer.from("plain words ".repeat(1000)),
      Buffer.from([0xff, 0xff]),
    ]);
    const path = write(dir, "late.dat", body);
    const chosen = await importChosenFile(path);
    expect(chosen).toMatchObject({ kind: "file", name: "late.dat" });
    if (chosen.kind !== "file") throw new Error("not file");
    expect(Buffer.from(chosen.data).equals(body)).toBe(true);
  });

  it("never follows a shortcut, enters a folder or reads a missing or unreadable file", async () => {
    const dir = fresh();
    const real = write(dir, "real.txt", "hi");
    const link = join(dir, "link.txt");
    symlinkSync(real, link);
    expect(await importChosenFile(link)).toEqual({ kind: "shortcut", name: "link.txt" });
    expect(await inspectPath(link)).toEqual({ kind: "shortcut" });
    expect(await importChosenFile(dir)).toMatchObject({ kind: "folder" });
    expect(await inspectPath(real)).toEqual({ kind: "regular", path: real });
    expect(await importChosenFile(join(dir, "gone.txt"))).toMatchObject({ kind: "unreadable" });
    const locked = write(dir, "locked.txt", "secret");
    chmodSync(locked, 0o000);
    if (process.getuid?.() !== 0) {
      expect(await importChosenFile(locked)).toMatchObject({ kind: "unreadable" });
    }
    chmodSync(locked, 0o600);
  });

  it("leaves the original untouched", async () => {
    const dir = fresh();
    const path = write(dir, "keep.txt", "same");
    const before = statSync(path);
    await importChosenFile(path);
    expect(readFileSync(path, "utf8")).toBe("same");
    expect(statSync(path).mtimeMs).toBe(before.mtimeMs);
  });

  it("refuses a >25 MB file in inspectPath and importChosenFile when its path contains a control character", async () => {
    const dir = fresh();
    const path = join(dir, "bad\nname.bin");
    writeFileSync(path, Buffer.from([0x00, 0x01, 0x02, 0x03]));
    truncateSync(path, 26 * 1024 * 1024);
    expect(await inspectPath(path)).toEqual({ kind: "other" });
    expect(await importChosenFile(path)).toMatchObject({ kind: "unreadable" });
  });
});
