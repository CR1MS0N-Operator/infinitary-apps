import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  type ResourceLoader,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { SessionSpec } from "../session/session";
import type { CompositionLaunch, CompositionPart } from "../storage/compositionStore";

/**
 * What one launch serves the model, part by part (round 2 of the
 * composition-truth plan): the base prompt, the captain-owned text appended
 * to it, every tool schema the session exposes, and every skill and
 * instruction file the resource loader handed it, each with its byte size
 * and hash. Assembled from the same loader and tool list the session is
 * opened with, so the record is what launched rather than a reread.
 */

function part(kind: CompositionPart["kind"], name: string, text: string): CompositionPart {
  return {
    kind,
    name,
    bytes: Buffer.byteLength(text, "utf8"),
    sha256: createHash("sha256").update(text, "utf8").digest("hex"),
    text,
  };
}

function schemaText(tool: ToolDefinition): string {
  return JSON.stringify({
    name: tool.name,
    label: tool.label,
    description: tool.description,
    parameters: tool.parameters,
  });
}

/** Instantiate the builtin coding tool definition Pi serves under this name. */
function builtinDefinition(name: string, cwd: string): ToolDefinition | null {
  switch (name) {
    case "read":
      return createReadToolDefinition(cwd) as unknown as ToolDefinition;
    case "bash":
      return createBashToolDefinition(cwd) as unknown as ToolDefinition;
    case "edit":
      return createEditToolDefinition(cwd) as unknown as ToolDefinition;
    case "write":
      return createWriteToolDefinition(cwd) as unknown as ToolDefinition;
    case "grep":
      return createGrepToolDefinition(cwd) as unknown as ToolDefinition;
    case "find":
      return createFindToolDefinition(cwd) as unknown as ToolDefinition;
    case "ls":
      return createLsToolDefinition(cwd) as unknown as ToolDefinition;
    default:
      return null;
  }
}

/**
 * The composition of the launch the caller is about to open. `tools` is the
 * custom list the session is created with; `builtinNames` names the coding
 * builtins enabled beside them, whose schemas Pi owns: each is instantiated
 * through Pi's own definition factory and serialized exactly as the custom
 * tools are, so the record measures what the launch serves. A name Pi has
 * no factory for records empty text rather than failing the launch.
 */
export function compositionOf(
  spec: SessionSpec,
  loader: ResourceLoader,
  tools: readonly ToolDefinition[],
  builtinNames: readonly string[],
): CompositionLaunch {
  const parts: CompositionPart[] = [];
  const prompt = loader.getSystemPrompt() ?? "";
  parts.push(part("prompt", "", prompt));
  for (const [index, appended] of loader.getAppendSystemPrompt().entries()) {
    if (appended) parts.push(part("served", String(index), appended));
  }
  for (const file of loader.getAgentsFiles().agentsFiles) {
    parts.push(part("instructions", file.path, file.content));
  }
  for (const skill of loader.getSkills().skills) {
    let content = "";
    try {
      content = readFileSync(skill.filePath, "utf8");
    } catch {
      // A skill the loader listed but the disk no longer holds records what it listed.
    }
    parts.push(part("skill", skill.name, content));
  }
  for (const tool of tools) {
    parts.push(part("tool", tool.name, schemaText(tool)));
  }
  for (const name of builtinNames) {
    let definition: ToolDefinition | null = null;
    try {
      definition = builtinDefinition(name, spec.cwd);
    } catch {
      // A definition Pi cannot instantiate for this copy records its name alone.
    }
    parts.push(part("tool", name, definition ? schemaText(definition) : ""));
  }
  return {
    backend: "pi",
    provider: spec.model?.provider ?? null,
    model: spec.model?.id ?? null,
    resumed:
      spec.shape.turns === "rolling" && spec.shape.record.resume
        ? spec.shape.record.resume.backend === "pi"
          ? spec.shape.record.resume.sessionFile
          : spec.shape.record.resume.sessionId
        : null,
    parts,
  };
}
