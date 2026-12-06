import type { ServedCapabilities } from "@shared/capabilities";
import type { TaskWriter } from "./taskWriter";
import { withShapeKey } from "./taskWriter";

/**
 * The capability set each session was actually served (INA2-12's plan, its
 * part 8): the first mate declares what a task needs, the host resolves it
 * with its own typed givens, and every open stamps the resolved set on the
 * record beside the declaration. The Info tab shows the newest, and a
 * changed set is a history entry of its own, so a person can see what a
 * crewmate was given and when it changed.
 *
 * A task recorded before capabilities carries no declaration and gets no
 * stamp: its sessions serve every skill, tool and connection, and writing a
 * stamp would claim a set it never had.
 */
export class TaskCapabilitiesLog {
  constructor(private readonly writer: TaskWriter) {}

  /**
   * The set this session opened with, on the record's `capabilities.served`
   * history. Written only when it differs from the newest entry, so a
   * resume of the same set adds no line.
   */
  recordServed(id: string, served: ServedCapabilities): void {
    const at = this.writer.now();
    this.writer.write(() => {
      const record = this.writer.mustGet(id);
      const declared = record.shape?.capabilities;
      if (!declared) return;
      // The stamp keeps the declaration's own field names, so the record has
      // one shape for a set and the record schema checks both.
      const entry = {
        ...(served.skills !== undefined ? { skills: [...served.skills] } : {}),
        ...(served.toolGroups !== undefined ? { tool_groups: [...served.toolGroups] } : {}),
        ...(served.integrations !== undefined ? { integrations: [...served.integrations] } : {}),
        ...(declared.why ? { why: declared.why } : {}),
        at,
      };
      const history = declared.served ?? [];
      const newest = history[history.length - 1];
      if (
        newest !== undefined &&
        JSON.stringify({ ...newest, at: 0 }) === JSON.stringify({ ...entry, at: 0 })
      )
        return;
      this.writer.patch(id, {
        shape: withShapeKey(record.shape, "capabilities", {
          ...declared,
          served: [...history, entry].slice(-64),
        }),
      });
    })();
  }

  /**
   * The set a task's crewmate is served now, as its newest open stamped it;
   * undefined for a task with no declaration, which serves everything.
   */
  servedOf(id: string): (ServedCapabilities & { at: number }) | undefined {
    const served = this.writer.mustGet(id).shape?.capabilities?.served;
    return served?.[served.length - 1];
  }
}
