import {
  CORE_TOOL_NAMES,
  FORGE_API_TOOLS,
  type ServedCapabilities,
  type TaskCapabilities,
  TOOL_GROUP_MEMBERS,
  type ToolGroup,
} from "@shared/capabilities";
import type { WorkShape } from "@shared/routingPolicy";
import type { CrewmateTool } from "../session/tools";

/**
 * Resolving a task's capabilities into what its crewmate's session opens
 * with (INA2-12's plan, approved). The record's declaration is the first
 * mate's; the host applies its typed givens here - core communication
 * tools always on, the unsafe-data-reader fence untouched, the forge and
 * workflow tools only where the hooks can serve them - and stamps the
 * resolved set in `capabilities.served` each time a session opens.
 *
 * A task recorded before capabilities carries no declaration: it is the
 * legacy shape, and everything it had is served unfiltered. Its sessions
 * keep behaving exactly as they did before this change.
 */

/**
 * Whether the task predates capabilities: no declaration at all. Legacy
 * sessions serve every skill, tool and connection, as they did before.
 */
export function capabilitiesLegacy(
  shape: Pick<WorkShape, "capabilities"> | null | undefined,
): boolean {
  return shape?.capabilities === undefined;
}

/** One group as the host's typed facts allow it for this task. */
export type CapabilityGivens = {
  /** The task ships a change or an operation, so the forge and workflow hooks exist. */
  forge?: boolean;
  /** The personal workspace's live panel exists. */
  panel?: boolean;
};

/**
 * The groups the first mate declared intersected with what the task's
 * typed facts allow (the givens): a group the hooks cannot serve is
 * dropped here, never at bind time, so the served stamp is honest.
 */
export function servedToolGroups(
  declared: readonly ToolGroup[] | undefined,
  givens: CapabilityGivens,
): ToolGroup[] {
  const groups = new Set(declared ?? []);
  // The record surface needs no typed gate: the callbacks exist everywhere.
  const out: ToolGroup[] = [];
  for (const group of groups) {
    if (group === "forge" && !givens.forge) continue;
    if (group === "workflow" && !givens.forge) continue;
    if (group === "panel" && !givens.panel) continue;
    out.push(group);
  }
  return out;
}

/** The set a session opens with, resolved from the declaration. */
export function servedCapabilities(
  capabilities: TaskCapabilities | undefined,
  givens: CapabilityGivens,
): ServedCapabilities {
  return {
    skills: capabilities?.skills ?? [],
    toolGroups: servedToolGroups(capabilities?.tool_groups, givens),
    integrations: capabilities?.integrations ?? [],
    ...(capabilities?.why ? { why: capabilities.why } : {}),
  };
}

/**
 * Which of the 24 crewmate tools a group grants. The core communication
 * tools are no group's and always bind; the forge API pair is the hooks'
 * own typed fact, never a group. A tool in no group list and no core list
 * binds too: the closed catalog is the host's, and a tool added later is
 * loud in review rather than silently withheld.
 */
export function capabilityServesTool(tool: CrewmateTool, groups: readonly ToolGroup[]): boolean {
  const name = tool.name as string;
  for (const group of TOOL_GROUP_MEMBERS_ENTRIES)
    if (group.members.includes(name)) return groups.includes(group.name);
  return true;
}

const TOOL_GROUP_MEMBERS_ENTRIES = (
  Object.entries(TOOL_GROUP_MEMBERS) as [ToolGroup, readonly string[]][]
).map(([name, members]) => ({ name, members }));

/** The crewmate tools of the resolved groups plus the always-on set. */
export function filterToolsByCapabilities<T extends CrewmateTool>(
  tools: readonly T[],
  groups: readonly ToolGroup[] | undefined,
): T[] {
  if (groups === undefined) return [...tools];
  return tools.filter((tool) => capabilityServesTool(tool, groups));
}

/** The tool names the core and the API pair hold, for the catalog's honesty. */
export const CAPABILITY_ALWAYS_ON = [...CORE_TOOL_NAMES, ...FORGE_API_TOOLS];

/**
 * The text a scoped session's prompt adds where the integrations command
 * would list nothing: why the list is empty and how a need is corrected.
 * Served to the model, so it stays English.
 */
// i18n-exempt: served to a crewmate, never shown to a person.
export const CAPABILITY_CORRECTION_NOTE =
  "Your capabilities are scoped to what this task needs. If you hit a missing skill, tool or integration connection, do not work around it: report it in your needs_firstmate line or your report, naming exactly what you need and why, and the first mate adds it.";

/**
 * A task's session capabilities as its record declares them, resolved with
 * the host's typed givens; undefined for a task recorded before capabilities,
 * which opens every skill, tool and connection as it did.
 *
 * The givens are the host's own facts, never the first mate's word: the forge
 * and workflow tools exist only where the task ships a change or an
 * operation, and the live panel only in the personal workspace.
 */
export function capabilitiesFor(
  record: { shape: WorkShape | null } | undefined,
  personal: boolean,
): ServedCapabilities | undefined {
  if (!record || capabilitiesLegacy(record.shape)) return undefined;
  const deliverable = record.shape?.deliverable ?? "change";
  return servedCapabilities(record.shape?.capabilities, {
    forge: deliverable === "change" || deliverable === "operation",
    panel: personal,
  });
}

/**
 * The connection names a task's declaration scopes its integrations to, read
 * at each call so a correction takes effect without reopening the session;
 * undefined for a task recorded before capabilities, which reaches every
 * connection as it did.
 */
export function declaredIntegrations(
  record: { shape: WorkShape | null } | undefined,
): readonly string[] | undefined {
  if (!record || capabilitiesLegacy(record.shape)) return undefined;
  return record.shape?.capabilities?.integrations ?? [];
}
