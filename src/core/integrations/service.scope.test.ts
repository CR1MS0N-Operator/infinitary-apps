import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { CrewCore } from "../orchestrator/crewCore";
import type { TaskRuntime } from "../orchestrator/crewRuntime";
import { CrewToolHooks } from "../orchestrator/crewToolHooks";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import type { IntegrationActionSpec, IntegrationBinding } from "./binding";
import { IntegrationsService } from "./service";
import type { TaskIntegrations } from "./serviceTypes";
import { IntegrationSettingsStore } from "./store";

/**
 * A task reaches only the connections its capabilities declared (INA2-12's
 * plan, the captain's answer "Hidden - an unselected connection is not
 * listed and every call of it is refused"). The scope is read at each call,
 * so a correction reaches a task whose conversation is already open. A task
 * recorded before capabilities declared nothing and keeps every connection.
 */

/** The action each server offers, so a test's call has something to run. */
const READ: IntegrationActionSpec = {
  name: "read",
  label: "Read the notes",
  effect: "reads",
  description: "Reads the server's own notes.",
  input: z.object({}),
};

/** Two MCP servers, so a scope has something to leave out. */
function twoServers() {
  const binding: IntegrationBinding = {
    kind: "mcp",
    many: true,
    connections: () => [
      {
        id: "mcp-notes",
        name: "Notes",
        account: null,
        health: "ok",
        actions: [READ, READ],
      },
      {
        id: "mcp-ledger",
        name: "Ledger",
        account: null,
        health: "ok",
        actions: [READ, READ],
      },
    ],
    add: async () => {
      throw new Error("this test adds no server");
    },
    check: async () => {},
    remove: () => {},
    call: async (id) => ({ text: `answered by ${id}` }),
  };
  const service = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(join(scratchDir("fm-integrations-scope-"), "integrations")),
  });
  /**
   * The connection rows a task reaches, without the app's own event sources:
   * those are always there, since no connection is their transport.
   */
  const connections = async (reach: TaskIntegrations) =>
    (await reach.list()).filter((row) => row.kind !== "app").map((row) => row.name);
  return { service, connections };
}

describe("a task's declared connections", () => {
  it("lists only what it declared, and refuses every other connection by name", async () => {
    const { service, connections } = twoServers();
    const scoped = service.forTask("task-1", () => ["Notes"]);
    expect(await connections(scoped)).toEqual(["Notes"]);
    // The refusal says the connection is not open, never that it does not exist.
    const refused = await scoped.call("Ledger", "read", {});
    expect(refused.refused).toBe("refused");
    expect(refused.text).toContain("Ledger is no connection this task declared");
    expect((await scoped.show("Ledger")).refused).toBe("refused");
    // A declared connection is reached through the service's own rules, which
    // ask the captain here; what no declared call ever says is that the
    // connection was never the task's.
    expect((await scoped.call("Notes", "read", {})).text).not.toContain(
      "no connection this task declared",
    );
  });

  it("reads the scope at each call, so a corrected set reaches an open conversation", async () => {
    const { service, connections } = twoServers();
    let declared: string[] = ["Notes"];
    const reach = service.forTask("task-1", () => declared);
    expect(await connections(reach)).toEqual(["Notes"]);
    declared = ["Notes", "Ledger"];
    expect(await connections(reach)).toEqual(["Notes", "Ledger"]);
    expect((await reach.call("Ledger", "read", {})).text).not.toContain(
      "no connection this task declared",
    );
  });

  it("keeps every connection for a task recorded before capabilities, and none for one that declared none", async () => {
    const { service, connections } = twoServers();
    const legacy = service.forTask("task-1");
    expect(await connections(legacy)).toEqual(["Notes", "Ledger"]);
    expect((await legacy.call("Ledger", "read", {})).text).not.toContain(
      "no connection this task declared",
    );
    const none = service.forTask("task-1", () => []);
    expect(await connections(none)).toEqual([]);
    expect((await none.call("Notes", "read", {})).refused).toBe("refused");
  });

  it("gives a task on a computer that runs work the commands of its declared connections only", async () => {
    const { service, connections } = twoServers();
    const tasks = new TaskService({
      db: openInMemoryDatabase(),
      strict: true,
      now: () => 1_000,
    });
    seedTask(tasks, { id: "placed", title: "Read the ledger", status: "running" });
    tasks.updateFields(
      "placed",
      { capabilities: { integrations: ["Notes"], why: "it reads the notes" } },
      "firstmate",
    );
    // The commands that computer runs are built here; the integrations stay
    // this Mac's and are answered through these hooks (docs/integrations.md).
    const hooks = new CrewToolHooks({
      options: {
        tasks,
        integrations: service,
        machines: { takesIntegrations: () => true },
      },
      now: () => 1_000,
    } as unknown as CrewCore);
    const built = (
      hooks as unknown as {
        taskCommandHooks(task: TaskRuntime, machine: string): { integrations?: TaskIntegrations };
      }
    ).taskCommandHooks({ id: "placed" } as TaskRuntime, "a-computer-that-runs-work");
    const reach = built.integrations;
    expect(reach).toBeDefined();
    if (!reach) return;
    expect(await connections(reach)).toEqual(["Notes"]);
    const refused = await reach.call("Ledger", "read", {});
    expect(refused.refused).toBe("refused");
    expect(refused.text).toContain("Ledger is no connection this task declared");
  });

  it("scopes an unsafe data reader's reach the same way, its own typed tools included", async () => {
    const { service, connections } = twoServers();
    const reader = service.forReader("task-1", () => ["Ledger"]);
    expect(await connections(reader)).toEqual(["Ledger"]);
    expect((await reader.call("Notes", "read", {})).refused).toBe("refused");
  });
});
