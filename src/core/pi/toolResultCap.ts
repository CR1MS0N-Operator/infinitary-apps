/**
 * Hard byte cap for single crewmate tool results (read and bash).
 * Enforced in UTF-8 bytes rather than UTF-16 code units so multi-byte text
 * cannot slip past the cap and blow up session context.
 */
export const MAX_TOOL_RESULT_BYTES = 48 * 1024;

function utf8ByteLengthOfCodePoint(codePoint: number): number {
  if (codePoint <= 0x7f) return 1;
  if (codePoint <= 0x7ff) return 2;
  if (codePoint <= 0xffff) return 3;
  return 4;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * Returns the longest prefix of `text` whose UTF-8 encoding is at most
 * `maxBytes` bytes, without splitting a UTF-8 codepoint or UTF-16 surrogate pair.
 */
export function sliceUtf8Head(text: string, maxBytes: number): string {
  if (maxBytes <= 0 || text.length === 0) return "";
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  let bytes = 0;
  let i = 0;
  while (i < text.length) {
    const codePoint = text.codePointAt(i) as number;
    const step = codePoint > 0xffff ? 2 : 1;
    const cpBytes = utf8ByteLengthOfCodePoint(codePoint);
    if (bytes + cpBytes > maxBytes) break;
    bytes += cpBytes;
    i += step;
  }
  return text.slice(0, i);
}

/**
 * Returns the longest suffix of `text` whose UTF-8 encoding is at most
 * `maxBytes` bytes, without splitting a UTF-8 codepoint or UTF-16 surrogate pair.
 */
export function sliceUtf8Tail(text: string, maxBytes: number): string {
  if (maxBytes <= 0 || text.length === 0) return "";
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  let bytes = 0;
  let i = text.length;
  while (i > 0) {
    const low = text.charCodeAt(i - 1);
    let step = 1;
    let cpBytes: number;
    if (i >= 2 && isLowSurrogate(low) && isHighSurrogate(text.charCodeAt(i - 2))) {
      step = 2;
      cpBytes = 4;
    } else {
      cpBytes = utf8ByteLengthOfCodePoint(low);
    }
    if (bytes + cpBytes > maxBytes) break;
    bytes += cpBytes;
    i -= step;
  }
  return text.slice(i);
}

function buildReadLinesNotice(
  startLine: number,
  shownLines: number,
  shownBytes: number,
  totalBytes: number,
  maxBytes: number,
): string {
  const endLine = startLine + shownLines - 1;
  const nextOffset = startLine + shownLines;
  // i18n-exempt: served to a model, never shown to a person
  return `\n\n[Output truncated to ${shownBytes} of ${totalBytes} bytes (${maxBytes} byte cap). Showing lines ${startLine}-${endLine}. Use offset=${nextOffset} to continue.]`;
}

function buildReadSingleLineNotice(
  startLine: number,
  shownBytes: number,
  totalBytes: number,
  maxBytes: number,
  hasNextLine: boolean,
): string {
  if (!hasNextLine) {
    // i18n-exempt: served to a model, never shown to a person
    return `\n\n[Line ${startLine} truncated to ${shownBytes} of ${totalBytes} bytes (${maxBytes} byte cap). It is the last line, so read a byte slice with bash.]`;
  }
  // i18n-exempt: served to a model, never shown to a person
  return `\n\n[Line ${startLine} truncated to ${shownBytes} of ${totalBytes} bytes (${maxBytes} byte cap). Use offset=${startLine + 1} for the next line, or inspect a byte slice with bash.]`;
}

export type CappedReadText = {
  text: string;
  truncated: boolean;
  shownLines: number;
  nextOffset?: number;
};

/**
 * Caps a read tool's text result to `maxBytes` UTF-8 bytes, including the
 * continuation notice. Keeps complete lines from the head when at least one
 * line fits; otherwise keeps a UTF-8-safe prefix of the first line.
 */
export function capReadToolText(
  text: string,
  opts: { startLine?: number; maxBytes?: number } = {},
): CappedReadText {
  const maxBytes = opts.maxBytes ?? MAX_TOOL_RESULT_BYTES;
  const startLine =
    opts.startLine !== undefined && Number.isFinite(opts.startLine) && opts.startLine >= 1
      ? Math.floor(opts.startLine)
      : 1;
  const totalBytes = Buffer.byteLength(text, "utf8");
  if (totalBytes <= maxBytes) {
    return {
      text,
      truncated: false,
      shownLines: text.length === 0 ? 0 : text.split("\n").length,
    };
  }

  // Scan complete lines only up to maxBytes so huge inputs do not split the whole string.
  const kept: string[] = [];
  const lineByteLengths: number[] = [];
  let accBytes = 0;
  let pos = 0;
  let firstLine = "";
  let firstLineCaptured = false;
  while (pos <= text.length) {
    const nl = text.indexOf("\n", pos);
    const end = nl === -1 ? text.length : nl;
    const line = text.slice(pos, end);
    const lineBytes = Buffer.byteLength(line, "utf8");
    if (!firstLineCaptured) {
      firstLine = line;
      firstLineCaptured = true;
    }
    const added = lineBytes + (kept.length > 0 ? 1 : 0);
    if (accBytes + added > maxBytes) break;
    kept.push(line);
    lineByteLengths.push(lineBytes);
    accBytes += added;
    if (nl === -1) break;
    pos = nl + 1;
  }

  while (kept.length > 0) {
    const notice = buildReadLinesNotice(startLine, kept.length, accBytes, totalBytes, maxBytes);
    if (accBytes + Buffer.byteLength(notice, "utf8") <= maxBytes) {
      return {
        text: `${kept.join("\n")}${notice}`,
        truncated: true,
        shownLines: kept.length,
        nextOffset: startLine + kept.length,
      };
    }
    kept.pop();
    const removed = lineByteLengths.pop() as number;
    accBytes -= removed + (kept.length > 0 ? 1 : 0);
  }

  // Whether more lines follow the first one; an offset past the last line is refused by the reader.
  const hasNextLine = text.length > firstLine.length;
  // Even line 1 alone exceeded the remaining budget after reserving the notice.
  const maxNoticeBytes = Buffer.byteLength(
    buildReadSingleLineNotice(startLine, maxBytes, totalBytes, maxBytes, hasNextLine),
    "utf8",
  );
  const budget = maxBytes - maxNoticeBytes;
  if (budget <= 0) {
    const fallback = buildReadSingleLineNotice(
      startLine,
      0,
      totalBytes,
      maxBytes,
      hasNextLine,
    ).trimStart();
    return {
      text: sliceUtf8Head(fallback, maxBytes),
      truncated: true,
      shownLines: 0,
      nextOffset: hasNextLine ? startLine + 1 : undefined,
    };
  }
  const head = sliceUtf8Head(firstLine, budget);
  const headBytes = Buffer.byteLength(head, "utf8");
  const notice = buildReadSingleLineNotice(startLine, headBytes, totalBytes, maxBytes, hasNextLine);
  return {
    text: `${head}${notice}`,
    truncated: true,
    shownLines: 1,
    nextOffset: hasNextLine ? startLine + 1 : undefined,
  };
}

function buildBashNotice(maxBytes: number, totalBytes: number, omittedBytes: number): string {
  // i18n-exempt: served to a model, never shown to a person
  return `[Output truncated to ${maxBytes} bytes (${totalBytes} bytes total, ${omittedBytes} earlier bytes omitted). Narrow the command or redirect output to a file and inspect with read using offset/limit.]\n`;
}

export type CappedBashText = {
  text: string;
  truncated: boolean;
};

/**
 * Caps a bash tool's result (`header + body`) to `maxBytes` UTF-8 bytes,
 * keeping `header` and the UTF-8-safe tail of `body` so exit diagnostics and
 * final test output survive.
 */
export function capBashToolText(
  header: string,
  body: string,
  opts: { maxBytes?: number } = {},
): CappedBashText {
  const maxBytes = opts.maxBytes ?? MAX_TOOL_RESULT_BYTES;
  const full = `${header}${body}`;
  const totalBytes = Buffer.byteLength(full, "utf8");
  if (totalBytes <= maxBytes) {
    return { text: full, truncated: false };
  }

  const headerBytes = Buffer.byteLength(header, "utf8");
  const maxNoticeBytes = Buffer.byteLength(
    buildBashNotice(maxBytes, totalBytes, totalBytes),
    "utf8",
  );
  const budget = maxBytes - headerBytes - maxNoticeBytes;
  if (budget <= 0) {
    const fallback = `${header}${buildBashNotice(maxBytes, totalBytes, totalBytes)}`;
    return { text: sliceUtf8Head(fallback, maxBytes), truncated: true };
  }

  const tail = sliceUtf8Tail(body, budget);
  const bodyBytes = Buffer.byteLength(body, "utf8");
  const tailBytes = Buffer.byteLength(tail, "utf8");
  const omittedBytes = Math.max(0, bodyBytes - tailBytes);
  const notice = buildBashNotice(maxBytes, totalBytes, omittedBytes);
  return {
    text: `${header}${notice}${tail}`,
    truncated: true,
  };
}
