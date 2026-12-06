import { access, readdir, readFile, stat } from "node:fs/promises";
import {
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  type ReadToolOptions,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { outsideWorkingCopy } from "../session/fencedReads";
import { capReadToolText, MAX_TOOL_RESULT_BYTES } from "./toolResultCap";

/** Throws the refusal when `path` leaves the working copy at `cwd`. */
function fence(cwd: string, path: string): void {
  const refused = outsideWorkingCopy(cwd, path);
  if (refused) throw new Error(refused);
}

/**
 * Wraps Pi's `read` tool definition so every text result is strictly capped to
 * `maxBytes` UTF-8 bytes (default 48 KB) with `offset=` continuation guidance.
 * Used by both fenced and unfenced crewmate sessions so oversized reads cannot
 * enter context.
 */
export function createCappedReadToolDefinition(
  cwd: string,
  options?: ReadToolOptions & { maxBytes?: number },
): ToolDefinition {
  const maxBytes = options?.maxBytes ?? MAX_TOOL_RESULT_BYTES;
  const base = createReadToolDefinition(cwd, options);
  const kb = Math.floor(maxBytes / 1024);
  return {
    ...base,
    description: `${base.description} Single tool results are capped at ${kb} KB (${maxBytes} bytes) with offset continuation.`,
    execute: async (toolCallId, params, signal, onUpdate, ctx) => {
      const readParams = params as Parameters<typeof base.execute>[1];
      const result = await base.execute(toolCallId, readParams, signal, onUpdate, ctx);
      const startLine = typeof readParams?.offset === "number" ? readParams.offset : undefined;
      let changed = false;
      let cappedText: string | undefined;
      const content = result.content.map((block) => {
        if (block.type !== "text") return block;
        const capped = capReadToolText(block.text, {
          ...(startLine !== undefined ? { startLine } : {}),
          maxBytes,
        });
        if (!capped.truncated) return block;
        changed = true;
        cappedText ??= capped.text;
        return { ...block, text: capped.text };
      });
      if (!changed) return result;
      const next = { ...result, content } as typeof result & { structuredContent?: unknown };
      if (typeof next.structuredContent === "string" && cappedText !== undefined) {
        next.structuredContent = cappedText;
      } else if (
        next.structuredContent &&
        typeof next.structuredContent === "object" &&
        "note" in next.structuredContent &&
        typeof (next.structuredContent as { note?: unknown }).note === "string" &&
        cappedText !== undefined
      ) {
        next.structuredContent = {
          ...(next.structuredContent as Record<string, unknown>),
          note: cappedText,
        };
      }
      return next;
    },
  } as ToolDefinition;
}

/**
 * A fenced session's whole file reach (`SessionSpec.fenced`): Pi's read and
 * ls, each checking every path it opens against the working copy, and grep,
 * which checks its search root and leaves the files beneath it to ripgrep,
 * which follows no links out of it.
 * Pi's find is left out: it runs its own search program on the path it is
 * given, with nothing of ours asked first.
 */
export function fencedPiReadTools(cwd: string): ToolDefinition[] {
  const read = createCappedReadToolDefinition(cwd, {
    operations: {
      readFile: async (path) => {
        fence(cwd, path);
        return readFile(path);
      },
      access: async (path) => {
        fence(cwd, path);
        await access(path);
      },
    },
  });
  // A thrown isDirectory reads as "Path not found", so the refusal is
  // never shown; the search simply does not run.
  const grep = createGrepToolDefinition(cwd, {
    operations: {
      isDirectory: async (path) => {
        fence(cwd, path);
        return (await stat(path)).isDirectory();
      },
      readFile: async (path) => {
        fence(cwd, path);
        return readFile(path, "utf8");
      },
    },
  });
  const ls = createLsToolDefinition(cwd, {
    operations: {
      exists: async (path) => {
        fence(cwd, path);
        return stat(path).then(
          () => true,
          () => false,
        );
      },
      stat: async (path) => {
        fence(cwd, path);
        return stat(path);
      },
      readdir: async (path) => {
        fence(cwd, path);
        return readdir(path);
      },
    },
  });
  return [read, grep, ls] as ToolDefinition[];
}
