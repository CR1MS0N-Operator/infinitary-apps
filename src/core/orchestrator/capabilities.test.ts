import {
  CORE_TOOL_NAMES,
  FORGE_API_TOOLS,
  TOOL_GROUP_MEMBERS,
  TOOL_GROUPS,
} from "@shared/capabilities";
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

describe("the declared set is the whole tool surface, at every declaration", () => {
  /**
   * The rule, in one sentence from the captain's words ("essentially have zero
   * tools or skills ... they don't need it"): a crewmate holds exactly the
   * always-on tools plus the members of the groups its task declared, and no
   * other app tool, whatever set was declared. Every one of the 2^5 = 32
   * subsets of the closed group list is run here, which is the whole input
   * space a declaration has, so the rule is checked in every case rather
   * than on a sample.
   */
  it("binds exactly the always-on tools and the declared groups' members, for all 32 subsets", () => {
    const alwaysOn = new Set<string>([
      ...CORE_TOOL_NAMES,
      ...FORGE_API_TOOLS,
      // A tool in no group and no core list binds always: the catalog's own gap.
      ...CREWMATE_TOOLS.map((tool) => tool.name).filter(
        (name) =>
          !TOOL_GROUPS.some((group) => TOOL_GROUP_MEMBERS[group].includes(name)) &&
          !CORE_TOOL_NAMES.includes(name as (typeof CORE_TOOL_NAMES)[number]) &&
          !FORGE_API_TOOLS.includes(name as (typeof FORGE_API_TOOLS)[number]),
      ),
    ]);
    let cases = 0;
    for (let bits = 0; bits < 1 << TOOL_GROUPS.length; bits += 1) {
      const declared = TOOL_GROUPS.filter((_, index) => (bits & (1 << index)) !== 0);
      const expected = new Set<string>(alwaysOn);
      for (const group of declared)
        for (const member of TOOL_GROUP_MEMBERS[group]) expected.add(member);
      const bound = filterToolsByCapabilities(CREWMATE_TOOLS, declared).map((tool) => tool.name);
      expect(new Set(bound), `declare ${declared.join("+") || "nothing"}`).toEqual(expected);
      // And never a duplicate, which would mean one tool answered to two groups.
      expect(bound.length).toBe(new Set(bound).size);
      cases += 1;
    }
    expect(cases).toBe(32);
  });
});
