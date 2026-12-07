import type { TaskCapabilities } from "@shared/capabilities";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import type { ModelSession } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";
import { capabilitiesFor, filterToolsByCapabilities } from "./capabilities";
import type { TaskRuntime } from "./crewRuntime";
import { stampCapabilities } from "./crewServes";

/** What a correction reads and asks of the crew, as the supervisor holds them. */
export type CapabilityCorrectionHost = {
  tasks: TaskService;
  /** The task running now, when its crewmate holds a conversation. */
  live(taskId: string): TaskRuntime | undefined;
  isPersonal(taskId: string): boolean;
  /** Run `then` as the task's running turn ends, or now when none runs. */
  atTurnOver(taskId: string, then: () => void): void;
  /** Let the conversation go, so the next turn opens one afresh. */
  letGo(taskId: string): void;
  /** Open the task's conversation again from `from`, told why. */
  renew(taskId: string, from: string): Promise<unknown>;
  note(taskId: string, text: string): void;
};

/**
 * A correction to a started task's capabilities (INA2-12's plan, the
 * captain's answer "patch live where possible"): the first mate replaced the
 * set through `update_task`, and the crewmate at work must have the new one
 * without losing its context where that is possible.
 *
 * Pi re-lists the active tools of a running conversation, so there the
 * correction lands in place and the work goes on. Claude and Antigravity
 * cannot re-list: their client replays the tool surface it recorded at its
 * start, so the honest correction is a renewal, which starts a new
 * conversation told why - the same divergence the plan recorded.
 *
 * The declaration is already written by the time this runs, so the
 * integrations' scope and the skills follow it at each call or reload; this
 * only moves the tool surface, and the skills a non-Pi backend stages.
 */
export class CapabilityCorrections {
  constructor(private readonly host: CapabilityCorrectionHost) {}

  /**
   * The task's set changed: served live where the backend can, renewed where
   * it cannot. Never mid-turn, so no tool a running turn is using goes away
   * under it.
   */
  changed(taskId: string, before: TaskCapabilities | undefined): void {
    const record = this.host.tasks.get(taskId);
    if (!record) return;
    if (JSON.stringify(before) === JSON.stringify(record.shape?.capabilities)) return;
    if (!this.host.live(taskId)?.session) return;
    this.host.atTurnOver(taskId, () => this.apply(taskId));
  }

  private apply(taskId: string): void {
    const record = this.host.tasks.get(taskId);
    const session = this.host.live(taskId)?.session;
    if (!record || !session) return;
    void this.serve(record, session).catch(() => {});
  }

  private async serve(record: TaskRecord, session: ModelSession): Promise<void> {
    const capabilities = capabilitiesFor(record, this.host.isPersonal(record.id));
    if (!capabilities) return;
    const names = filterToolsByCapabilities(CREWMATE_TOOLS, capabilities.toolGroups).map(
      (tool) => tool.name,
    );
    if (!session.serveCapabilities) {
      this.renew(record.id);
      return;
    }
    const outcome = await session.serveCapabilities(names, capabilities.skills ?? []);
    // The conversation now serves the corrected set, so the record says so:
    // the Info tab reads the newest stamp (INA2-12's plan, its part 8).
    if (outcome === "live") stampCapabilities(this.host.tasks, record.id, capabilities);
    else this.renew(record.id);
  }

  /** A conversation that cannot take the set live starts a new one, told why. */
  private renew(taskId: string): void {
    const from = this.host.tasks.get(taskId)?.sessionFile;
    const task = this.host.live(taskId);
    if (!from || !task) return;
    if (task.turn.busy) {
      this.host.atTurnOver(taskId, () => this.renew(taskId));
      return;
    }
    // i18n-exempt: A task's Activity line, still English like the host's other notices (docs/i18n.md).
    this.host.note(
      taskId,
      "its capabilities changed, so it continues in a new conversation that opens with the new set; the earlier one is kept",
    );
    this.host.letGo(taskId);
    void this.host.renew(taskId, from).catch(() => {});
  }
}
