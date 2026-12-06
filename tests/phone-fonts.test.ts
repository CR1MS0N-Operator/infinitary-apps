import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const FONTS_CSS = resolve(ROOT, ".claude/skills/infinitary-design/tokens/fonts.css");
const DESIGN_FONTS_DIR = resolve(ROOT, ".claude/skills/infinitary-design/assets/fonts");
const PHONE_FONTS_DIR = resolve(ROOT, "ios/Infinitary/InfinitaryApp/Fonts");

// WOFF2 known table tags indexed by the 6-bit flag in the table directory (W3C WOFF2 §5.1).
const WOFF2_KNOWN_TAGS = [
  "cmap",
  "head",
  "hhea",
  "hmtx",
  "maxp",
  "name",
  "OS/2",
  "post",
  "cvt ",
  "fpgm",
  "glyf",
  "loca",
  "prep",
  "CFF ",
  "VORG",
  "EBDT",
  "EBLC",
  "gasp",
  "hdmx",
  "kern",
  "LTSH",
  "PCLT",
  "VDMX",
  "vhea",
  "vmtx",
  "BASE",
  "GDEF",
  "GPOS",
  "GSUB",
  "EBSC",
  "JSTF",
  "MATH",
  "CBDT",
  "CBLC",
  "COLR",
  "CPAL",
  "SVG ",
  "sbix",
  "acnt",
  "avar",
  "bdat",
  "bloc",
  "bsln",
  "cvar",
  "fdsc",
  "feat",
  "fmtx",
  "fvar",
  "gvar",
  "hsty",
  "just",
  "lcar",
  "mort",
  "morx",
  "opbd",
  "prop",
  "trak",
  "Zapf",
  "Silf",
  "Glat",
  "Gloc",
  "Feat",
  "Sill",
] as const;

interface FontFaceRule {
  family: string;
  style: string;
  file: string;
  ranges: Set<number>;
}

function must<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`Missing ${label}`);
  return value;
}

function parseUnicodeRange(spec: string): Set<number> {
  const codepoints = new Set<number>();
  for (const part of spec.split(",")) {
    const trimmed = part.trim();
    const match = /^U\+([0-9A-Fa-f]+)(?:-([0-9A-Fa-f]+))?$/.exec(trimmed);
    if (!match?.[1]) throw new Error(`Unrecognized unicode-range token: ${trimmed}`);
    const start = Number.parseInt(match[1], 16);
    const end = match[2] ? Number.parseInt(match[2], 16) : start;
    for (let cp = start; cp <= end; cp += 1) codepoints.add(cp);
  }
  return codepoints;
}

function parseNormalFontFaces(css: string): FontFaceRule[] {
  const rules: FontFaceRule[] = [];
  for (const match of css.matchAll(/@font-face\s*\{([^}]+)\}/g)) {
    const block = match[1];
    if (!block) continue;
    const family = /font-family:\s*'([^']+)'/.exec(block)?.[1];
    const style = /font-style:\s*(\w+)/.exec(block)?.[1];
    const file = /url\(\.\.\/assets\/fonts\/([^)]+)\)/.exec(block)?.[1];
    const rangeSpec = /unicode-range:\s*([^;]+);/.exec(block)?.[1];
    if (!family || !style || !file || !rangeSpec) continue;
    if (style !== "normal") continue;
    rules.push({ family, style, file, ranges: parseUnicodeRange(rangeSpec) });
  }
  return rules;
}

function readUIntBase128(buf: Buffer, offset: number): [number, number] {
  let value = 0;
  let pos = offset;
  for (let i = 0; i < 5; i += 1) {
    const byte = must(buf[pos], `WOFF2 UIntBase128 byte at ${pos}`);
    pos += 1;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) return [value, pos];
  }
  throw new Error("Invalid WOFF2 UIntBase128");
}

function readCmapTable(cmap: Buffer): Set<number> {
  const numTables = cmap.readUInt16BE(2);
  const codepoints = new Set<number>();
  let format12Offset = -1;
  let format4Offset = -1;
  for (let i = 0; i < numTables; i += 1) {
    const rec = 4 + i * 8;
    const platformID = cmap.readUInt16BE(rec);
    const encodingID = cmap.readUInt16BE(rec + 2);
    const subOffset = cmap.readUInt32BE(rec + 4);
    const format = cmap.readUInt16BE(subOffset);
    if (format === 12 && (platformID === 0 || (platformID === 3 && encodingID === 10))) {
      format12Offset = subOffset;
    } else if (format === 4 && (platformID === 0 || (platformID === 3 && encodingID === 1))) {
      format4Offset = subOffset;
    }
  }
  if (format12Offset >= 0) {
    const numGroups = cmap.readUInt32BE(format12Offset + 12);
    for (let i = 0; i < numGroups; i += 1) {
      const g = format12Offset + 16 + i * 12;
      const start = cmap.readUInt32BE(g);
      const end = cmap.readUInt32BE(g + 4);
      for (let cp = start; cp <= end; cp += 1) codepoints.add(cp);
    }
    return codepoints;
  }
  if (format4Offset >= 0) {
    const segCount = cmap.readUInt16BE(format4Offset + 6) / 2;
    const endCodesStart = format4Offset + 14;
    const startCodesStart = endCodesStart + segCount * 2 + 2;
    const idDeltaStart = startCodesStart + segCount * 2;
    const idRangeOffsetStart = idDeltaStart + segCount * 2;
    for (let i = 0; i < segCount; i += 1) {
      const endCode = cmap.readUInt16BE(endCodesStart + i * 2);
      const startCode = cmap.readUInt16BE(startCodesStart + i * 2);
      if (startCode === 0xffff && endCode === 0xffff) continue;
      const idDelta = cmap.readInt16BE(idDeltaStart + i * 2);
      const idRangeOffset = cmap.readUInt16BE(idRangeOffsetStart + i * 2);
      for (let cp = startCode; cp <= endCode; cp += 1) {
        let glyphId: number;
        if (idRangeOffset === 0) {
          glyphId = (cp + idDelta) & 0xffff;
        } else {
          const roPos = idRangeOffsetStart + i * 2 + idRangeOffset + (cp - startCode) * 2;
          const raw = cmap.readUInt16BE(roPos);
          glyphId = raw === 0 ? 0 : (raw + idDelta) & 0xffff;
        }
        if (glyphId !== 0) codepoints.add(cp);
      }
    }
    return codepoints;
  }
  throw new Error("No Unicode format 4 or format 12 cmap subtable found");
}

function readWoff2Cmap(buf: Buffer): Set<number> {
  if (buf.subarray(0, 4).toString("ascii") !== "wOF2") throw new Error("Not a WOFF2 file");
  const numTables = buf.readUInt16BE(12);
  const totalCompressedSize = buf.readUInt32BE(20);
  let pos = 48;
  const entries: { tag: string; streamLength: number }[] = [];
  for (let i = 0; i < numTables; i += 1) {
    const flags = must(buf[pos], `WOFF2 flags at ${pos}`);
    pos += 1;
    const tagIndex = flags & 0x3f;
    const transformVersion = (flags >> 6) & 0x03;
    let tag: string;
    if (tagIndex === 63) {
      tag = buf.subarray(pos, pos + 4).toString("ascii");
      pos += 4;
    } else {
      tag = must(WOFF2_KNOWN_TAGS[tagIndex], `WOFF2 known tag ${tagIndex}`);
    }
    const [origLength, nextPos] = readUIntBase128(buf, pos);
    pos = nextPos;
    const hasTransform =
      tag === "glyf" || tag === "loca" ? transformVersion !== 3 : transformVersion !== 0;
    let streamLength = origLength;
    if (hasTransform) {
      const [tLen, afterTLen] = readUIntBase128(buf, pos);
      streamLength = tLen;
      pos = afterTLen;
    }
    entries.push({ tag, streamLength });
  }
  const stream = brotliDecompressSync(buf.subarray(pos, pos + totalCompressedSize));
  let streamOffset = 0;
  for (const entry of entries) {
    if (entry.tag === "cmap") {
      return readCmapTable(stream.subarray(streamOffset, streamOffset + entry.streamLength));
    }
    streamOffset += entry.streamLength;
  }
  throw new Error("No cmap table found in WOFF2");
}

function readTtfTables(buf: Buffer): Map<string, Buffer> {
  const numTables = buf.readUInt16BE(4);
  const tables = new Map<string, Buffer>();
  for (let i = 0; i < numTables; i += 1) {
    const rec = 12 + i * 16;
    const tag = buf.subarray(rec, rec + 4).toString("ascii");
    const offset = buf.readUInt32BE(rec + 8);
    const length = buf.readUInt32BE(rec + 12);
    tables.set(tag, buf.subarray(offset, offset + length));
  }
  return tables;
}

function readTtfNames(nameTable: Buffer): Map<number, string> {
  const count = nameTable.readUInt16BE(2);
  const stringOffset = nameTable.readUInt16BE(4);
  const names = new Map<number, string>();
  for (let i = 0; i < count; i += 1) {
    const rec = 6 + i * 12;
    const platformID = nameTable.readUInt16BE(rec);
    const encodingID = nameTable.readUInt16BE(rec + 2);
    const languageID = nameTable.readUInt16BE(rec + 4);
    const nameID = nameTable.readUInt16BE(rec + 6);
    const length = nameTable.readUInt16BE(rec + 8);
    const offset = nameTable.readUInt16BE(rec + 10);
    if (platformID === 3 && (encodingID === 1 || encodingID === 10) && languageID === 0x409) {
      const raw = nameTable.subarray(stringOffset + offset, stringOffset + offset + length);
      // UTF-16BE to UTF-16LE for Buffer.toString("utf16le")
      const swapped = Buffer.allocUnsafe(raw.length);
      for (let j = 0; j + 1 < raw.length; j += 2) {
        swapped[j] = must(raw[j + 1], `UTF-16BE low byte at ${j + 1}`);
        swapped[j + 1] = must(raw[j], `UTF-16BE high byte at ${j}`);
      }
      names.set(nameID, swapped.toString("utf16le"));
    }
  }
  return names;
}

function readTtfWghtAxis(fvar: Buffer): { min: number; def: number; max: number } | undefined {
  const axesOffset = fvar.readUInt16BE(4);
  const axisCount = fvar.readUInt16BE(8);
  const axisSize = fvar.readUInt16BE(10);
  for (let i = 0; i < axisCount; i += 1) {
    const rec = axesOffset + i * axisSize;
    const tag = fvar.subarray(rec, rec + 4).toString("ascii");
    if (tag === "wght") {
      return {
        min: fvar.readInt32BE(rec + 4) / 65536,
        def: fvar.readInt32BE(rec + 8) / 65536,
        max: fvar.readInt32BE(rec + 12) / 65536,
      };
    }
  }
  return undefined;
}

/**
 * INF-9051 part 2: the phone's bundled TTFs cover every unicode-range that the design skill's
 * tokens/fonts.css serves for that face, keeping family/PostScript names, metrics, and the wght axis.
 */
describe("phone bundled fonts", () => {
  const css = readFileSync(FONTS_CSS, "utf8");
  const normalFaces = parseNormalFontFaces(css);

  const specs = [
    {
      cssFamily: "Space Grotesk",
      ttfFile: "SpaceGrotesk.ttf",
      expectedFamily: "Space Grotesk Light",
      expectedPostScript: "SpaceGrotesk-Light",
      expectedWght: { min: 300, def: 300, max: 700 },
      expectedMetrics: { unitsPerEm: 1000, ascent: 984, descent: -292, lineGap: 0 },
      sampleWords: "trưởng Được zażółć gęślą Příliš žluťoučký İğşçöü",
    },
    {
      cssFamily: "JetBrains Mono",
      ttfFile: "JetBrainsMono.ttf",
      expectedFamily: "JetBrains Mono",
      expectedPostScript: "JetBrainsMono-Regular",
      expectedWght: { min: 100, def: 400, max: 800 },
      expectedMetrics: { unitsPerEm: 1000, ascent: 1020, descent: -300, lineGap: 0 },
      sampleWords: "trưởng Được zażółć gęślą Příliš İğşçöü αβγΩ жщЯё",
    },
  ] as const;

  for (const spec of specs) {
    it(`${spec.ttfFile} covers every unicode-range tokens/fonts.css serves for ${spec.cssFamily}`, () => {
      const faceRules = normalFaces.filter((r) => r.family === spec.cssFamily);
      expect(faceRules.length).toBeGreaterThanOrEqual(3);

      const ttfBuf = readFileSync(resolve(PHONE_FONTS_DIR, spec.ttfFile));
      const tables = readTtfTables(ttfBuf);
      const ttfCmap = readCmapTable(must(tables.get("cmap"), `${spec.ttfFile} cmap table`));

      const missingBySubset: string[] = [];
      for (const rule of faceRules) {
        const woff2Buf = readFileSync(resolve(DESIGN_FONTS_DIR, rule.file));
        const woff2Cmap = readWoff2Cmap(woff2Buf);
        const missing: string[] = [];
        for (const cp of woff2Cmap) {
          if (rule.ranges.has(cp) && !ttfCmap.has(cp)) {
            missing.push(`U+${cp.toString(16).toUpperCase().padStart(4, "0")}`);
          }
        }
        if (missing.length > 0) {
          missingBySubset.push(
            `${rule.file}: missing ${missing.length} codepoints (${missing.slice(0, 8).join(", ")})`,
          );
        }
      }
      expect(missingBySubset).toEqual([]);

      for (const ch of spec.sampleWords) {
        const cp = must(ch.codePointAt(0), `codepoint for ${JSON.stringify(ch)}`);
        expect(
          ttfCmap.has(cp),
          `${spec.ttfFile} missing ${JSON.stringify(ch)} (U+${cp.toString(16).toUpperCase()})`,
        ).toBe(true);
      }
    });

    it(`${spec.ttfFile} keeps family/PostScript names, metrics, and wght axis`, () => {
      const ttfBuf = readFileSync(resolve(PHONE_FONTS_DIR, spec.ttfFile));
      const tables = readTtfTables(ttfBuf);
      const names = readTtfNames(must(tables.get("name"), `${spec.ttfFile} name table`));
      expect(names.get(1)).toBe(spec.expectedFamily);
      expect(names.get(6)).toBe(spec.expectedPostScript);
      expect(names.get(14)).toContain("OFL");

      const wght = readTtfWghtAxis(must(tables.get("fvar"), `${spec.ttfFile} fvar table`));
      expect(wght).toEqual(spec.expectedWght);

      const head = must(tables.get("head"), `${spec.ttfFile} head table`);
      const hhea = must(tables.get("hhea"), `${spec.ttfFile} hhea table`);
      expect({
        unitsPerEm: head.readUInt16BE(18),
        ascent: hhea.readInt16BE(4),
        descent: hhea.readInt16BE(6),
        lineGap: hhea.readInt16BE(8),
      }).toEqual(spec.expectedMetrics);
    });
  }

  it("keeps the SIL Open Font License notice for both faces", () => {
    const notice = readFileSync(resolve(PHONE_FONTS_DIR, "Font-licenses.txt"), "utf8");
    expect(notice).toContain("Space Grotesk");
    expect(notice).toContain("JetBrains Mono");
    expect(notice).toContain("SIL OPEN FONT LICENSE Version 1.1");
  });
});
