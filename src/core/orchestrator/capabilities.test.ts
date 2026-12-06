import { TOOL_GROUP_MEMBERS, TOOL_GROUPS } from "@shared/capabilities";
import { describe, expect, it } from "vitest";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import {
  capabilitiesFor,
  capabilitiesLegacy,
  capabilityServesTool,
  declaredIntegrations,
  filterToolsByCapabilities,
  servedCapabilities,
  servedToolGroups,
} from "./capabilities";

/**
 * A task's capabilities resolve to what its crewmate's session opens with
 * (INA2-12's plan, from the captain's words: "we can always have our
 * crewmates or sub agents essentially have zero tools or skills or MCP's
 * loaded they don't need it"). Each fact is said once here: the closed
 * groups hold real crewmate tools, a declared set filters to its groups plus
 * the always-on tools, the host's typed givens drop a group the task cannot
 * serve, and a task recorded before capabilities keeps everything.
 */

describe("a task's capabilities decide the tool surface", () => {
  it("names only real crewmate tools in its closed groups, and leaves the core set out of every group", () => {
    const names = new Set(CREWMATE_TOOLS.map((tool) => tool.name));
    const grouped = new Set<string>();
    for (const group of TOOL_GROUPS) {
      for (const member of TOOL_GROUP_MEMBERS[group]) {
        // A group naming a tool the crewmate does not hold would silently withhold nothing.
        expect(names, `${group}: ${member}`).toContain(member);
        // One tool in two groups would bind or unbind by the order of a list.
        expect(grouped.has(member), `${member} is in two groups`).toBe(false);
        grouped.add(member);
      }
    }
    // The core communication set binds whatever the declaration says, so it is no group's.
    for (const core of ["report", "emit_card", "reply", "close_card", "note_progress", "tasks"])
      expect(grouped.has(core), core).toBe(false);
  });

  it("binds a declared group's tools with the core set, and withholds the groups nobody declared", () => {
    const names = (groups: readonly ("forge" | "workflow" | "panel" | "web" | "record")[]) =>
      filterToolsByCapabilities(CREWMATE_TOOLS, groups).map((tool) => tool.name);
    const none = names([]);
    // Zero by default: nothing grouped binds, and every core tool still does.
    for (const name of ["report", "emit_card", "reply", "close_card", "note_progress", "tasks"])
      expect(none).toContain(name);
    for (const name of ["prepare_change", "check_change", "web_read", "start_program"])
      expect(none).not.toContain(name);
    const forge = names(["forge"]);
    expect(forge).toContain("show_merge_card");
    expect(forge).toContain("emit_card");
    expect(forge).not.toContain("check_change");
    const both = names(["forge", "workflow"]);
    expect([...both].sort()).toEqual(
      [...forge, "check_change", "read_workflow", "download_artifact"].sort(),
    );
    // A tool in no group binds always, so a group added later cannot hide one.
    const ungrouped = CREWMATE_TOOLS.filter((tool) => tool.name === "report");
    expect(ungrouped).toHaveLength(1);
    expect(ungrouped.every((tool) => capabilityServesTool(tool, ["web"]))).toBe(true);
  });

  it("serves the whole bound set to a task recorded before capabilities", () => {
    expect(filterToolsByCapabilities(CREWMATE_TOOLS, undefined)).toEqual([...CREWMATE_TOOLS]);
    expect(capabilitiesLegacy({})).toBe(true);
    expect(capabilitiesLegacy({ capabilities: { skills: [] } })).toBe(false);
    expect(capabilitiesFor({ shape: { kind: "implement" } }, false)).toBeUndefined();
    expect(declaredIntegrations({ shape: { kind: "implement" } })).toBeUndefined();
  });

  it("drops a declared group the task's own typed facts cannot serve, so the stamp is honest", () => {
    const givens = { forge: false, panel: false };
    expect(servedToolGroups(["forge", "workflow", "panel", "web"], givens)).toEqual(["web"]);
    expect(
      servedCapabilities(
        { tool_groups: ["forge", "web"], skills: ["design"], why: "one page" },
        {
          forge: true,
        },
      ),
      // A group the givens cannot serve is dropped; web needs no typed gate.
    ).toMatchObject({ skills: ["design"], toolGroups: ["forge", "web"], why: "one page" });
    // A declaration with no lists is zero, never undefined: it scopes the session.
    expect(servedCapabilities({}, { forge: true })).toMatchObject({
      skills: [],
      toolGroups: [],
      integrations: [],
    });
  });

  it("reads a declaration's connections now, so a correction reaches a running task", () => {
    const record = {
      shape: { kind: "implement" as const, capabilities: { integrations: ["Notes"] } },
    };
    expect(declaredIntegrations(record)).toEqual(["Notes"]);
    // The host resolves the same record again at each call, never a copy from open.
    record.shape.capabilities.integrations = ["Notes", "GitHub"];
    expect(declaredIntegrations(record)).toEqual(["Notes", "GitHub"]);
    expect(capabilitiesFor(record, false)?.integrations).toEqual(["Notes", "GitHub"]);
  });
});
