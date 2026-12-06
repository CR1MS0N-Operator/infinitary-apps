import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { encode } from "@toon-format/toon";
import { AxiError } from "axi-sdk-js";
import { appToolCommandSpec } from "./appToolRegistry";
import type { AxiArguments, AxiCommand, AxiFlagKind, TaskAxiCli } from "./cli";
import type { ChannelReply } from "./protocol";

/**
 * Schema-driven AXI bridge for the 22 crewmate app tools (INF-9584 part 1,
 * `command-bridge`). Runs in the isolated command process (`axiProcess.ts`)
 * with zero imports from the core tool implementations: AxiChannel passes the
 * serializable `{ name, description, parameters }` specs of the task's bound
 * tools, and every call forwards over IPC to the tool's own `run` on the host.
 */

export type JsonSchema = Record<string, unknown>;

export type BridgeToolSpec = {
  readonly name: string;
  readonly description: string;
  readonly parameters: JsonSchema;
};

export type AppToolOp = "app.call" | "app.home";

export type AppToolOpInput = {
  "app.call": { tool: string; params: Record<string, unknown> };
  "app.home": { command: string };
};

export type AppToolAnswer = {
  text?: string;
  data?: Record<string, unknown>;
  refused?: "refused" | "invalid";
};

export type AppToolReply = ChannelReply<AppToolAnswer>;

export type AppToolConnection = {
  call: <Op extends AppToolOp>(
    command: string,
    op: Op,
    input: AppToolOpInput[Op],
  ) => Promise<AppToolReply>;
};

type FieldKind = "string" | "integer" | "number" | "boolean" | "scalar-array" | "json";

type FieldDescriptor = {
  readonly name: string;
  readonly kebab: string;
  readonly flag: string;
  readonly noFlag?: string;
  readonly fileFlag?: string;
  readonly jsonFlag?: string;
  readonly kind: FieldKind;
  readonly itemKind?: "string" | "integer" | "number" | "boolean";
  readonly required: boolean;
  readonly schema: JsonSchema;
  readonly description?: string;
  readonly enumValues?: readonly string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Converts `snake_case` and `camelCase` field names to `--kebab-case` flags. */
export function fieldToKebab(fieldName: string): string {
  return fieldName
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase();
}

export function fieldToFlag(fieldName: string): string {
  return `--${fieldToKebab(fieldName)}`;
}

function scalarItemKind(
  schema: JsonSchema,
): "string" | "integer" | "number" | "boolean" | undefined {
  const type = schema.type;
  if (type === "string" || type === "integer" || type === "number" || type === "boolean")
    return type;
  return undefined;
}

function classifyField(schema: JsonSchema): {
  kind: FieldKind;
  itemKind?: "string" | "integer" | "number" | "boolean";
} {
  const type = schema.type;
  if (type === "boolean") return { kind: "boolean" };
  if (type === "integer") return { kind: "integer" };
  if (type === "number") return { kind: "number" };
  if (type === "string") return { kind: "string" };
  if (type === "array") {
    const items = isRecord(schema.items) ? schema.items : undefined;
    const item = items ? scalarItemKind(items) : undefined;
    if (item) return { kind: "scalar-array", itemKind: item };
    return { kind: "json" };
  }
  return { kind: "json" };
}

function enumStrings(schema: JsonSchema): string[] | undefined {
  if (Array.isArray(schema.enum) && schema.enum.every((item) => typeof item === "string")) {
    return schema.enum as string[];
  }
  return undefined;
}

/**
 * Walks a JSON Schema recursively and collects every field's `description`
 * verbatim, matching `agyFieldGuide`'s path notation (`a.b`, `a[]`, `a|1`).
 */
export function collectFieldDescriptions(
  schema: JsonSchema,
  path = "",
  out: Array<{ path: string; description: string }> = [],
): Array<{ path: string; description: string }> {
  if (typeof schema.description === "string" && schema.description.length > 0 && path) {
    out.push({ path, description: schema.description });
  }
  for (const [key, value] of Object.entries(schema)) {
    if (key === "description") continue;
    if (
      (key === "properties" || key === "patternProperties" || key === "$defs") &&
      isRecord(value)
    ) {
      for (const [name, child] of Object.entries(value)) {
        if (!isRecord(child)) continue;
        const next =
          key === "properties"
            ? path
              ? `${path}.${name}`
              : name
            : key === "$defs"
              ? `#${name}`
              : `${path}.*`;
        collectFieldDescriptions(child, next, out);
      }
    } else if ((key === "anyOf" || key === "oneOf" || key === "allOf") && Array.isArray(value)) {
      value.forEach((member, index) => {
        if (isRecord(member)) collectFieldDescriptions(member, `${path}|${index + 1}`, out);
      });
    } else if (key === "prefixItems" && Array.isArray(value)) {
      value.forEach((member, index) => {
        if (isRecord(member)) collectFieldDescriptions(member, `${path}[${index}]`, out);
      });
    } else if (key === "items" && isRecord(value)) {
      collectFieldDescriptions(value, `${path}[]`, out);
    } else if (key === "additionalProperties" && isRecord(value)) {
      collectFieldDescriptions(value, `${path}.*`, out);
    }
  }
  return out;
}

function buildFieldDescriptors(parameters: JsonSchema): FieldDescriptor[] {
  const properties = isRecord(parameters.properties) ? parameters.properties : {};
  const requiredSet = new Set(
    Array.isArray(parameters.required)
      ? (parameters.required.filter((item) => typeof item === "string") as string[])
      : [],
  );
  const takenFlags = new Set<string>(["--input"]);
  const entries = Object.entries(properties).filter((entry): entry is [string, JsonSchema] =>
    isRecord(entry[1]),
  );
  for (const [name] of entries) {
    takenFlags.add(fieldToFlag(name));
  }
  const fields: FieldDescriptor[] = [];
  for (const [name, schema] of entries) {
    const kebab = fieldToKebab(name);
    const flag = `--${kebab}`;
    const { kind, itemKind } = classifyField(schema);
    const description = typeof schema.description === "string" ? schema.description : undefined;
    const enumValues = enumStrings(schema);
    let noFlag: string | undefined;
    let fileFlag: string | undefined;
    let jsonFlag: string | undefined;
    if (kind === "boolean") {
      const candidate = `--no-${kebab}`;
      if (!takenFlags.has(candidate)) {
        takenFlags.add(candidate);
        noFlag = candidate;
      }
    } else if (kind === "string" || kind === "json" || kind === "scalar-array") {
      const candidateFile = `--${kebab}-file`;
      if (!takenFlags.has(candidateFile)) {
        takenFlags.add(candidateFile);
        fileFlag = candidateFile;
      }
      if (kind === "scalar-array") {
        const candidateJson = `--${kebab}-json`;
        if (!takenFlags.has(candidateJson)) {
          takenFlags.add(candidateJson);
          jsonFlag = candidateJson;
        }
      }
    }
    fields.push({
      name,
      kebab,
      flag,
      ...(noFlag ? { noFlag } : {}),
      ...(fileFlag ? { fileFlag } : {}),
      ...(jsonFlag ? { jsonFlag } : {}),
      kind,
      ...(itemKind ? { itemKind } : {}),
      required: requiredSet.has(name),
      schema,
      ...(description ? { description } : {}),
      ...(enumValues ? { enumValues } : {}),
    });
  }
  return fields;
}

function invalid(message: string, help: string[]): never {
  throw new AxiError(message, "VALIDATION_ERROR", help);
}

function fieldHelpLines(
  commandName: string,
  verb: string,
  field: Pick<FieldDescriptor, "name" | "flag" | "description" | "enumValues">,
): string[] {
  const lines: string[] = [];
  if (field.description) lines.push(`${field.flag} (${field.name}): ${field.description}`);
  if (field.enumValues)
    // i18n-exempt: served to the crew in English
    lines.push(`Allowed values for ${field.flag}: ${field.enumValues.join(", ")}`);
  // i18n-exempt: served to the crew in English
  lines.push(`Run \`${commandName} ${verb} --help\` for every flag and field description`);
  return lines;
}

function readUtf8File(rawPath: string, cwd: string, label: string, help: string[]): string {
  const target = isAbsolute(rawPath) ? rawPath : resolve(cwd || ".", rawPath);
  try {
    return readFileSync(target, "utf8");
  } catch {
    // i18n-exempt: served to the crew in English
    invalid(`Cannot read ${label} file: ${rawPath}`, help);
  }
}

function parseScalar(
  raw: string,
  kind: "string" | "integer" | "number" | "boolean",
  commandName: string,
  verb: string,
  field: FieldDescriptor,
): string | number | boolean {
  const help = fieldHelpLines(commandName, verb, field);
  if (kind === "string") return raw;
  if (kind === "boolean") {
    if (raw === "true") return true;
    if (raw === "false") return false;
    invalid(
      // i18n-exempt: served to the crew in English
      `Invalid boolean for ${field.flag}: ${JSON.stringify(raw)} (expected true or false)`,
      help,
    );
  }
  const trimmed = raw.trim();
  // i18n-exempt: served to the crew in English
  if (!trimmed) invalid(`Invalid ${kind} for ${field.flag}: empty value`, help);
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    // i18n-exempt: served to the crew in English
    invalid(`Invalid ${kind} for ${field.flag}: ${JSON.stringify(raw)}`, help);
  }
  if (kind === "integer" && !Number.isInteger(parsed)) {
    // i18n-exempt: served to the crew in English
    invalid(`Invalid integer for ${field.flag}: ${JSON.stringify(raw)}`, help);
  }
  return parsed;
}

/**
 * Parses CLI `AxiArguments` into the parameter object handed to the host,
 * where `validateToolArgs` runs the same schema check every runtime runs.
 */
export function parseAppToolParams(
  commandName: string,
  verb: string,
  tool: BridgeToolSpec,
  args: AxiArguments,
  cwd: string,
): Record<string, unknown> {
  const fields = buildFieldDescriptors(tool.parameters);
  if (args.positional.length > 0) {
    // i18n-exempt: served to the crew in English
    invalid(
      `${verb} takes flags rather than positional arguments: unexpected ${JSON.stringify(args.positional[0])}`,
      [`Run \`${commandName} ${verb} --help\` for accepted flags`],
    );
  }

  const params: Record<string, unknown> = Object.create(null);

  const inputPath = args.flags["--input"];
  if (typeof inputPath === "string") {
    // i18n-exempt: served to the crew in English
    const raw = readUtf8File(inputPath, cwd, "--input", [
      `Pass a JSON object file to --input, or run \`${commandName} ${verb} --help\``,
    ]);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // i18n-exempt: served to the crew in English
      invalid(`--input file is not valid JSON: ${inputPath}`, [
        `Ensure ${inputPath} holds one JSON object`,
      ]);
    }
    if (!isRecord(parsed)) {
      // i18n-exempt: served to the crew in English
      invalid(`--input file must hold one JSON object: ${inputPath}`, [
        `Ensure ${inputPath} holds a JSON object matching \`${commandName} ${verb} --help\``,
      ]);
    }
    for (const [k, v] of Object.entries(parsed)) {
      if (v !== undefined) params[k] = v;
    }
  }

  for (const field of fields) {
    const help = fieldHelpLines(commandName, verb, field);
    const hasMain = Object.hasOwn(args.flags, field.flag);
    const hasNo = field.noFlag !== undefined && Object.hasOwn(args.flags, field.noFlag);
    const hasFile = field.fileFlag !== undefined && Object.hasOwn(args.flags, field.fileFlag);
    const hasJson = field.jsonFlag !== undefined && Object.hasOwn(args.flags, field.jsonFlag);

    if (field.kind === "boolean") {
      if (hasMain && hasNo) {
        // i18n-exempt: served to the crew in English
        invalid(`Cannot pass both ${field.flag} and ${field.noFlag}`, help);
      }
      if (hasMain) params[field.name] = true;
      else if (hasNo) params[field.name] = false;
      continue;
    }

    if (field.kind === "string") {
      if (hasMain && hasFile) {
        // i18n-exempt: served to the crew in English
        invalid(`Cannot pass both ${field.flag} and ${field.fileFlag}`, help);
      }
      if (hasMain) {
        params[field.name] = String(args.flags[field.flag]);
      } else if (hasFile && field.fileFlag) {
        const path = String(args.flags[field.fileFlag]);
        params[field.name] = readUtf8File(path, cwd, field.fileFlag, help);
      }
      continue;
    }

    if (field.kind === "integer" || field.kind === "number") {
      if (hasMain) {
        params[field.name] = parseScalar(
          String(args.flags[field.flag]),
          field.kind,
          commandName,
          verb,
          field,
        );
      }
      continue;
    }

    if (field.kind === "scalar-array") {
      const sources = Number(hasMain) + Number(hasJson) + Number(hasFile);
      if (sources > 1) {
        // i18n-exempt: served to the crew in English
        invalid(
          `Pass only one of ${field.flag}, ${field.jsonFlag ?? ""} or ${field.fileFlag ?? ""}`.replace(
            /\s+,/g,
            ",",
          ),
          help,
        );
      }
      if (hasMain) {
        const rawItems = args.flags[field.flag];
        const list = Array.isArray(rawItems) ? rawItems : [String(rawItems)];
        params[field.name] = list.map((item) =>
          parseScalar(item, field.itemKind ?? "string", commandName, verb, field),
        );
      } else if (hasJson && field.jsonFlag) {
        const raw = String(args.flags[field.jsonFlag]);
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          // i18n-exempt: served to the crew in English
          invalid(`Invalid JSON for ${field.jsonFlag}`, help);
        }
        params[field.name] = parsed;
      } else if (hasFile && field.fileFlag) {
        const path = String(args.flags[field.fileFlag]);
        const raw = readUtf8File(path, cwd, field.fileFlag, help);
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          // i18n-exempt: served to the crew in English
          invalid(`Invalid JSON in ${field.fileFlag} file: ${path}`, help);
        }
        params[field.name] = parsed;
      }
      continue;
    }

    // Object or array-of-objects: accepts inline JSON, @file, or --<flag>-file.
    if (hasMain && hasFile) {
      // i18n-exempt: served to the crew in English
      invalid(`Cannot pass both ${field.flag} and ${field.fileFlag}`, help);
    }
    if (hasMain) {
      const raw = String(args.flags[field.flag]);
      const jsonText = raw.startsWith("@")
        ? readUtf8File(raw.slice(1), cwd, field.flag, help)
        : raw;
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        // i18n-exempt: served to the crew in English
        invalid(`Invalid JSON for ${field.flag}`, help);
      }
      params[field.name] = parsed;
    } else if (hasFile && field.fileFlag) {
      const path = String(args.flags[field.fileFlag]);
      const jsonText = readUtf8File(path, cwd, field.fileFlag, help);
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        // i18n-exempt: served to the crew in English
        invalid(`Invalid JSON in ${field.fileFlag} file: ${path}`, help);
      }
      params[field.name] = parsed;
    }
  }

  // Fail fast with field help when a required top-level flag is absent; the
  // host runs `validateToolArgs` for full schema validation (pattern, length,
  // item-count, enum, and nested shapes).
  for (const field of fields) {
    if (field.required && params[field.name] === undefined) {
      // i18n-exempt: served to the crew in English
      invalid(
        `Missing required field "${field.name}" (${field.flag})`,
        fieldHelpLines(commandName, verb, field),
      );
    }
  }

  return { ...params };
}

function answerOutput(answer: AppToolAnswer, help: string[]): string {
  if (answer.data) {
    if (Object.hasOwn(answer.data, "help") || help.length === 0) {
      return help.length > 0
        ? `${encode(answer.data)}\n${encode({ help })}\n`
        : `${encode(answer.data)}\n`;
    }
    return `${encode({ ...answer.data, help })}\n`;
  }
  const text = answer.text ?? "";
  if (text.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (isRecord(parsed)) {
        if (Object.hasOwn(parsed, "help") || help.length === 0) {
          return help.length > 0
            ? `${encode(parsed)}\n${encode({ help })}\n`
            : `${encode(parsed)}\n`;
        }
        return `${encode({ ...parsed, help })}\n`;
      }
      return `${encode({ result: parsed, ...(help.length > 0 ? { help } : {}) })}\n`;
    } catch {
      // Plain prose answer: wrap in TOON `result` beside help lines.
    }
  }
  return `${encode({ result: text || "ok", ...(help.length > 0 ? { help } : {}) })}\n`;
}

function refusal(answer: AppToolAnswer, lead = ""): never {
  // i18n-exempt: served to the crew in English
  throw new AxiError(
    `${lead}${answer.text ?? "Refused."}`,
    answer.refused === "invalid" ? "VALIDATION_ERROR" : "REFUSED",
  );
}

/** Formats an `AppToolReply` as TOON with help lines, or throws an AxiError on refusal/busy. */
export function renderAppToolReply(
  commandName: string,
  verb: string,
  reply: AppToolReply,
  help: string[],
): string {
  switch (reply.kind) {
    case "answer":
      if (reply.answer.refused) refusal(reply.answer);
      return answerOutput(reply.answer, help);
    case "running":
      // i18n-exempt: served to the crew in English
      return `${encode({
        running: verb,
        note: `The command is still answering past this shell's time limit; its answer is kept for your next \`${commandName}\` command.`,
        help: [
          `Run \`${commandName}\` to read its answer once it finishes`,
          `Never run ${verb} again for it: that would do it twice`,
        ],
      })}\n`;
    case "earlier": {
      // i18n-exempt: served to the crew in English
      const lead = `Your earlier ${reply.command} finished, so this ${verb} was not run; run it again if you still need it`;
      if (reply.answer.refused) refusal(reply.answer, `${lead}: `);
      return `${encode({ earlier: lead })}\n${answerOutput(reply.answer, help)}`;
    }
    case "busy":
      // i18n-exempt: served to the crew in English
      throw new AxiError(
        `Your earlier ${reply.command} is still running, so this command was not run`,
        "BUSY",
        [`Run \`${commandName}\` to read the earlier answer once it finishes, then run this again`],
      );
  }
}

function usageForVerb(verb: string, fields: readonly FieldDescriptor[]): string {
  const parts = [verb];
  for (const field of fields) {
    if (!field.required) continue;
    const token =
      field.kind === "boolean"
        ? field.flag
        : field.kind === "json"
          ? `${field.flag} <json|@file>`
          : `${field.flag} <${field.name}>`;
    parts.push(token);
  }
  if (fields.some((f) => !f.required)) parts.push("[options]");
  // i18n-exempt: served to the crew in English
  parts.push("[--input <file.json>]");
  return parts.join(" ");
}

function buildVerbCommand(
  commandName: string,
  verb: string,
  tool: BridgeToolSpec,
  cwd: string,
): AxiCommand<AppToolConnection> {
  const fields = buildFieldDescriptors(tool.parameters);
  const flags: Record<string, AxiFlagKind> = { "--input": "value" };
  const flagHelp: Record<string, string> = {
    // i18n-exempt: served to the crew in English
    "--input": "Path to a JSON file supplying the whole call's parameters as one object.",
  };
  const helpFlags: Record<string, Record<string, unknown>> = {};

  for (const field of fields) {
    flags[field.flag] =
      field.kind === "boolean" ? "switch" : field.kind === "scalar-array" ? "values" : "value";
    if (field.description) flagHelp[field.flag] = field.description;
    if (field.noFlag) {
      flags[field.noFlag] = "switch";
      if (field.description)
        // i18n-exempt: served to the crew in English
        flagHelp[field.noFlag] = `Set ${field.name} to false. ${field.description}`;
    }
    if (field.fileFlag) {
      flags[field.fileFlag] = "value";
      // i18n-exempt: served to the crew in English
      flagHelp[field.fileFlag] =
        field.kind === "string"
          ? `Read ${field.name} from a UTF-8 file.`
          : `Read ${field.name} JSON from a file.`;
    }
    if (field.jsonFlag) {
      flags[field.jsonFlag] = "value";
      // i18n-exempt: served to the crew in English
      flagHelp[field.jsonFlag] = `Supply ${field.name} as a JSON array.`;
    }

    const entry: Record<string, unknown> = {
      field: field.name,
      // i18n-exempt: served to the crew in English
      type:
        field.kind === "scalar-array"
          ? `array<${field.itemKind ?? "string"}> (repeatable)`
          : field.kind === "json"
            ? `${String(field.schema.type ?? "json")} (inline JSON or @file)`
            : field.kind,
      ...(field.required ? { required: true } : {}),
      ...(field.enumValues ? { enum: field.enumValues } : {}),
      ...(field.noFlag ? { negate: field.noFlag } : {}),
      ...(field.fileFlag ? { file: field.fileFlag } : {}),
      ...(field.jsonFlag ? { json: field.jsonFlag } : {}),
      ...(field.description ? { description: field.description } : {}),
    };
    helpFlags[field.flag] = entry;
  }

  // i18n-exempt: served to the crew in English
  helpFlags["--input"] = {
    type: "file (JSON object)",
    description: "Supply the whole call's parameters from one JSON file.",
  };

  // Nested descriptions (e.g. `story.why`, `actions[].effect`) are preserved word for word.
  const nestedDescriptions = collectFieldDescriptions(tool.parameters).filter(
    (entry) => entry.path.includes(".") || entry.path.includes("[") || entry.path.includes("|"),
  );

  const helpDetails: Record<string, unknown> = {
    tool: tool.name,
    flags: helpFlags,
    ...(nestedDescriptions.length > 0 ? { fields: nestedDescriptions } : {}),
  };

  // i18n-exempt: served to the crew in English
  const answerHelp = [`Run \`${commandName} ${verb} --help\` for flags and rules`];

  return {
    usage: usageForVerb(verb, fields),
    description: tool.description,
    flags,
    flagHelp,
    helpDetails,
    run: async (args, connection) => {
      const params = parseAppToolParams(commandName, verb, tool, args, cwd);
      const reply = await connection.call(verb, "app.call", { tool: tool.name, params });
      return renderAppToolReply(commandName, verb, reply, answerHelp);
    },
  };
}

/**
 * Builds the `TaskAxiCli` for one of the six bridged commands from the task's
 * bound `BridgeToolSpec` entries. Only verbs whose tools are present in `specs`
 * are registered.
 */
export function appToolAxi(
  commandName: string,
  specs: readonly BridgeToolSpec[],
  version: string,
  connect: () => Promise<AppToolConnection>,
  cwd = "",
): TaskAxiCli<AppToolConnection> {
  const def = appToolCommandSpec(commandName);
  if (!def) throw new Error(`Unknown bridged app-tool command: ${commandName}`);
  const byName = new Map(specs.map((spec) => [spec.name, spec]));
  const commands: Record<string, AxiCommand<AppToolConnection>> = Object.create(null);
  const availableVerbs: string[] = [];

  for (const { verb, tool } of def.verbs) {
    const spec = byName.get(tool);
    if (!spec) continue;
    commands[verb] = buildVerbCommand(def.command, verb, spec, cwd);
    availableVerbs.push(verb);
  }

  // i18n-exempt: served to the crew in English
  const homeHelp = [
    ...availableVerbs.map((verb) => `Run \`${def.command} ${verb} --help\` for flags and rules`),
    `Run \`${def.command} --help\` for every verb`,
  ];

  return {
    name: def.command,
    description: def.description,
    version,
    connect,
    commands,
    home: async (connection) => {
      const reply = await connection.call(def.command, "app.home", { command: def.command });
      return renderAppToolReply(def.command, def.command, reply, homeHelp);
    },
  };
}
