import { describe, expect, it } from "vitest";
import {
  ANTIGRAVITY_CONTROL_PROFILE,
  ANTIGRAVITY_CREW_PROFILE,
} from "../antigravity/antigravitySession";
import { createAntigravitySessionFactory } from "../antigravity/session";
import { CLAUDE_CONTROL_PROFILE } from "../claude/claudeQueryCore";
import { createClaudeSessionFactory } from "../claude/session";
import { crewmateSessionSpec } from "../orchestrator/crewSession";
import { seatSessionSpec } from "../orchestrator/seat";
import { appPathsFor } from "../paths";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import { questionSessionSpec } from "./questionSession";
import {
  admissionRefusal,
  refusedRoles,
  SESSION_ROLES,
  type SessionRoleId,
  type SessionTemplate,
  templateNeeds,
} from "./roles";
import { LOCAL_MACHINE_ID, type SessionSpec } from "./session";

const PATHS = appPathsFor("/session-roles");
const MODEL = { provider: "anthropic", id: "claude-haiku-4-5" };
const CLAUDE_BINDING = { backend: "claude", accountId: "acct-1" } as const;

/** The presets the app opens, built the way their own callers build them. */
function specs(): Record<SessionTemplate, SessionSpec> {
  return {
    seat: seatSessionSpec({
      paths: PATHS,
      binding: CLAUDE_BINDING,
      model: MODEL,
      tools: [],
    }),
    crewmate: crewmateSessionSpec(
      PATHS,
      { taskId: "task-1", machineId: LOCAL_MACHINE_ID, cwd: "/session-roles", model: MODEL },
      CLAUDE_BINDING,
    ),
    question: questionSessionSpec({
      homeDir: PATHS.firstmateHomeDir,
      binding: CLAUDE_BINDING,
      model: MODEL,
      instruction: "Answer with one word.",
    }),
  };
}

const roleIds = Object.keys(SESSION_ROLES) as SessionRoleId[];

describe("the roles and templates the app opens", () => {
  it("gives every role a template, and gives every carried role a template some open role uses", () => {
    const opened = new Set<SessionTemplate>();
    for (const id of roleIds) {
      const role = SESSION_ROLES[id];
      expect(role.templates.length, `${id} names no template`).toBeGreaterThan(0);
      if (role.opens) for (const template of role.templates) opened.add(template);
    }
    // Nothing may ride a preset that no role opens: carried material would
    // then have no session to be carried in.
    for (const id of roleIds) {
      const role = SESSION_ROLES[id];
      if (role.opens) continue;
      for (const template of role.templates) {
        expect(opened, `${id} rides the ${template} preset, which opens nothing`).toContain(
          template,
        );
      }
    }
    // The three presets are the three roles that open sessions of their own.
    expect([...opened].sort()).toEqual(["crewmate", "question", "seat"]);
  });

  it("asks a harness for each preset's needs, so a queued-steer harness is refused the seat alone", () => {
    const built = specs();
    // A harness that answers a steer only at the next turn: what a harness
    // this app does not ship yet could report (`docs/architecture.md` §2).
    const queued = { ...PI_CONTROL_PROFILE, steer: "followup-queue" } as const;
    const refusal = admissionRefusal(queued, built.seat.needs);
    expect(refusal).toContain("firstmate-seat");
    expect(refusal).toContain("steer native");
    // The two presets whose roles need nothing are served by either harness.
    expect(admissionRefusal(queued, built.crewmate.needs)).toBeUndefined();
    expect(admissionRefusal(queued, built.question.needs)).toBeUndefined();
  });

  it("keeps each shipped harness to the roles its own profile can serve", () => {
    const table: Array<[string, ReturnType<typeof refusedRoles>]> = [
      ["pi", refusedRoles(PI_CONTROL_PROFILE)],
      ["claude", refusedRoles(CLAUDE_CONTROL_PROFILE)],
      ["antigravity's seat", refusedRoles(ANTIGRAVITY_CONTROL_PROFILE)],
      ["antigravity's crewmate", refusedRoles(ANTIGRAVITY_CREW_PROFILE)],
    ];
    expect(table).toEqual([
      ["pi", []],
      ["claude", []],
      // The seat's own agent takes a steer into the running turn.
      ["antigravity's seat", []],
      // A crewmate's conversation on that program waits for its next turn, so
      // the one role it cannot serve is the seat - the fact the role list
      // states, and the reason the seat is never opened there.
      ["antigravity's crewmate", ["firstmate-seat"]],
    ]);
  });

  it("refuses a spec its harness cannot serve, naming what the session needs", async () => {
    const built = specs();
    const claude = createClaudeSessionFactory({ configDir: "/session-roles/claude" });
    // Claude runs its own background work, so it can never prove a stop: a
    // session needing the host's is refused instead of opened against it.
    await expect(claude.open({ ...built.seat, needs: { backgroundWork: "host" } })).rejects.toThrow(
      /backgroundWork host/,
    );
    await expect(claude.open({ ...built.seat, needs: { backgroundWork: "host" } })).rejects.toThrow(
      /reports backgroundWork client/,
    );
    // The program pushes no plan-window quota events of its own.
    const antigravity = createAntigravitySessionFactory({} as never);
    await expect(
      antigravity.open({
        ...built.crewmate,
        binding: { backend: "antigravity", accountId: "acct-1" },
        needs: { quotaEvents: true },
      }),
    ).rejects.toThrow(/quotaEvents true/);
    // What each harness does serve: every preset, admitted with the needs the
    // preset asks for, so no shipped harness loses a role to this list.
    for (const [template, spec] of Object.entries(built) as Array<[SessionTemplate, SessionSpec]>) {
      expect(spec.needs, `${template} asks nothing the app opens`).toEqual(templateNeeds(template));
    }
  });
});
