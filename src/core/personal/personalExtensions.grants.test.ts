import type { PersonalSnapshot } from "@shared/personal/manifest";
import { mountVersionOf } from "@shared/personal/mounts";
import { describe, expect, it, vi } from "vitest";
import { commitAll, harness, PANEL, windowFor } from "../../../tests/helpers/personalPanelHarness";
import { seedTask } from "../tasks/seedTask";
import { PersonalExtensions } from "./personalExtensions";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

describe("PersonalExtensions answers a manifest-only grant change", () => {
  it("answers a manifest-only grant change truthfully, with no content edit to move the version", async () => {
    // PERS-10's replacement: the manifest gains an sql grant and NOTHING
    // else changes, so the compiled version is the same; place_panel must
    // hear the remounted body's word, never the stopped word of the mount
    // without the grant, or the crewmate needs a no-op edit to panel.tsx.
    const h = await harness();
    seedTask(h.tasks, { id: "t-grants", title: "Build a token watch", status: "running" });
    const window = windowFor(() => ({ state: "drawn", why: null }));
    const service = await PersonalExtensions.start({
      ...h,
      watch: false,
      mounts: window.mounts,
      emit: (channel, payload) => {
        h.emit(channel, payload);
        if (channel === "inf:plugins:personal") window.answer(payload as PersonalSnapshot);
      },
    });
    try {
      h.write("tokens/manifest.json", JSON.stringify({ api: 2, title: "Tokens" }));
      h.write("tokens/panel.tsx", PANEL);
      commitAll(h.workspaceDir);
      await service.refresh();
      const committed = service.snapshot().extensions[0];
      expect(committed).toMatchObject({ id: "tokens", sql: [], error: null });
      service.beginLiveTask("t-grants");
      // The manifest-only edit: the grant lands, the panel sources never move.
      h.write(
        "tokens/manifest.json",
        JSON.stringify({ api: 2, title: "Tokens", sql: ["v_usage_v1"] }),
      );
      const placed = await service.place("t-grants", "tokens");
      const granted = service.snapshot().extensions[0];
      // Same compiled version; the window's answer for the grant-keyed mount
      // identity is what place returns - drawn, never the stale mount's word.
      expect(granted).toMatchObject({ sql: ["v_usage_v1"] });
      expect(granted?.frame?.version).toBe(committed?.frame?.version);
      const identity = mountVersionOf(granted?.frame ?? null, [], ["v_usage_v1"]);
      expect(identity).not.toBe(committed?.frame?.version);
      expect(placed).toMatchObject({
        ok: true,
        panels: [
          { id: "tokens", placed: true, mount: { state: "drawn", version: identity }, last: null },
        ],
      });
      await service.commitTurn("t-grants", "Grant the token watch its usage view.");
      expect(service.snapshot().extensions[0]?.sql).toEqual(["v_usage_v1"]);
    } finally {
      service.dispose();
    }
  });
});
