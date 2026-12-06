import { z } from "zod";

/**
 * The typed capability set a task is commissioned with (INA2-12's plan,
 * approved): which skills, tool groups and integration connections its
 * crewmate's session opens with. Zero by default: the first mate declares
 * what the task needs on spawn or filing, and nothing unselected reaches
 * the model - not even as metadata. The host applies the typed givens
 * itself (a read-only answer task never gets forge tools; the
 * unsafe-data-reader fence is untouched) and the core communication tools
 * are always on, since every crewmate must report.
 *
 * The record's field (`WorkShape.capabilities`) carries the first mate's
 * declaration and its one-line why; `served` keeps each resolved set as it
 * was actually stamped on a session, for the Info tab.
 */

/** The closed list of app-tool groups the first mate may name, owned by the host. */
export const TOOL_GROUPS = ["forge", "workflow", "panel", "web", "record"] as const;
export type ToolGroup = (typeof TOOL_GROUPS)[number];

/**
 * The crewmate tool names in each group (INA2-12's plan): curated, since
 * per-tool selection is noise. The core communication tools - report,
 * emit_card, reply, close_card, note_progress, file_followup, tasks,
 * knowledge - are no group: they are always on, as the plan says, because
 * every task must communicate.
 */
export const TOOL_GROUP_MEMBERS: Record<ToolGroup, readonly string[]> = {
  // Shipping work where the project lives: the change pair and the merge card.
  forge: ["prepare_change", "open_change", "show_merge_card"],
  // Reading and repairing the project's checks, and rerunning them.
  workflow: ["check_change", "read_workflow", "download_artifact"],
  // The live-build checks of the personal workspace's panels.
  panel: ["lint_panel", "place_panel", "capture_panel"],
  // Reading a public page, for evidence and research.
  web: ["web_read"],
  // The wider record surface beyond communication: programs, required-action corrections, knowledge writes.
  record: ["start_program", "revise_required_action", "record_knowledge"],
};

/** The core tools every crewmate always holds, never a group (`bindTools` never withholds them). */
export const CORE_TOOL_NAMES = [
  "report",
  "emit_card",
  "close_card",
  "note_progress",
  "file_followup",
  "reply",
  "tasks",
  "knowledge",
] as const;

/** The API pair where the project lives is no group either: which tasks get it stays the hooks' own typed fact. */
export const FORGE_API_TOOLS = ["github_read", "github_write"] as const;

/**
 * The typed capability set as the first mate declares it. Every member is
 * a name it read in its capability catalog; the host drops what it cannot
 * resolve at open and the record says so.
 */
export const capabilitiesSchema = z.object({
  /** Skill names, matched case-sensitively against the skill folders' names. */
  skills: z.array(z.string().min(1).max(256)).max(256).optional(),
  /** App-tool groups from the closed list. */
  tool_groups: z.array(z.enum(TOOL_GROUPS)).max(TOOL_GROUPS.length).optional(),
  /** Integration connection names the task may reach; absent or empty hides every connection. */
  integrations: z.array(z.string().min(1).max(256)).max(256).optional(),
  /** The first mate's one-line reason for the set, recorded on the task. */
  why: z.string().max(1024).optional(),
});
export type TaskCapabilities = z.infer<typeof capabilitiesSchema>;

/**
 * The capabilities a session opens with, resolved by the host from the
 * record's declaration and its own givens, stamped on the session's
 * record beside the contract stamp. `skills` and `integrations` undefined
 * mean unfiltered - the shape a task recorded before capabilities carries.
 */
export type ServedCapabilities = {
  skills?: readonly string[];
  toolGroups?: readonly ToolGroup[];
  integrations?: readonly string[];
  why?: string;
};

/** The catalog line the first mate reads for one tool group: its name and which tools it holds. */
export function toolGroupCatalog(): { name: ToolGroup; tools: readonly string[] }[] {
  return TOOL_GROUPS.map((name) => ({ name, tools: TOOL_GROUP_MEMBERS[name] }));
}
