import type { AutomationSpec } from "@shared/automation";
import * as m from "@shared/i18n/messages.generated";
import { rulePaths } from "@shared/projectFiles";
import type { ScheduleRecord } from "../storage/scheduleStore";
import { normalized } from "./scheduleTimes";

/**
 * A change to a rule its project file declares (docs/project-files.md,
 * "In Settings and on the phone"): its name, times, prompt and project are the
 * file's and the repository's, so a save that changes one is refused,
 * naming the file. Turning it on or off, its standing answers and its notes
 * stay the captain's. A save that sends the fields unchanged, as Settings
 * does with Turn on, passes.
 */
export function fileRuleRefusal(
  record: ScheduleRecord,
  changes: {
    name?: string;
    spec?: AutomationSpec;
    prompt?: string;
    projectId?: string | null;
    delete?: true;
  },
): string | undefined {
  const source = record.source;
  if (!source) return undefined;
  const changed =
    changes.delete === true ||
    (changes.name !== undefined && changes.name.trim() !== (record.name ?? "")) ||
    (changes.prompt !== undefined && changes.prompt.trim() !== record.prompt) ||
    (changes.spec !== undefined &&
      stable(normalized(changes.spec)) !== stable(normalized(record.spec))) ||
    (changes.projectId !== undefined && (changes.projectId || undefined) !== record.projectId);
  if (!changed) return undefined;
  const [json, md] = rulePaths(source.key);
  return changes.delete
    ? m.projectFilesRuleDelete({ json, md })
    : m.projectFilesRuleRefused({ json, md });
}

/** The same text for the same value whatever order its keys came in. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : inner,
  );
}
