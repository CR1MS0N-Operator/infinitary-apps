import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type StubApi, startStubApi } from "../../../tests/helpers/anthropicDialect";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { crewmateToolDelegate } from "../../../tests/helpers/crewmateToolDelegate";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { filterToolsByCapabilities } from "../orchestrator/capabilities";
import { bindTools } from "../session/tools";
import { CREWMATE_TOOLS } from "./crewmateTaskTools";
import { createPiSessionFactory } from "./session";

/**
 * What a scoped crewmate's Pi conversation is served (INA2-12's plan, from
 * the captain's words: "we can always have our crewmates or sub agents
 * essentially have zero tools or skills or MCP's loaded they don't need it").
 * Each check reads the request Pi actually sent to the model: the skills in
 * its system prompt and the tools it offered there. A correction re-lists the
 * same conversation's tools in place, keeping it, which is the captain's
 * "patch live where possible".
 */

const PROVIDER = "fm-scoped";
const MODEL = "stub-1";

let api: StubApi;

beforeAll(async () => {
  api = await startStubApi();
});

afterAll(async () => {
  await api.close();
});

function put(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

function plantSkill(root: string, name: string, description: string): void {
  put(
    join(root, ".claude", "skills", name, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\nFollow ${name}.\n`,
  );
}

/** A Pi crewmate on a working copy holding two skills, served the given set. */
async function world() {
  const root = scratchDir("infinitary-pi-scoped-");
  const store = join(root, "store");
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const modelsPath = join(store, "models.json");
  writeFileSync(
    modelsPath,
    JSON.stringify({
      providers: {
        [PROVIDER]: {
          name: "Scope stub",
          baseUrl: api.url,
          api: "anthropic-messages",
          apiKey: "stub-key",
          models: [{ id: MODEL, name: "Stub", input: ["text"], maxTokens: 32_000 }],
        },
      },
    }),
  );
  const runtime = await ModelRuntime.create({
    authPath: join(store, "auth.json"),
    modelsPath,
    allowModelNetwork: false,
  });
  const cwd = join(root, "worktrees", "repo");
  mkdirSync(cwd, { recursive: true });
  writeFileSync(join(cwd, "AGENTS.md"), "Rivets are counted in pairs.\n");
  plantSkill(cwd, "design", "The design rules.");
  plantSkill(cwd, "release", "How to release.");
  const bound = bindTools(CREWMATE_TOOLS, { ...crewmateToolDelegate(), cwd });
  const open = (spec: { tools: typeof bound; reserve?: typeof bound; skills: string[] }) =>
    createPiSessionFactory({ agentDir: join(root, "pi-agent") }).open({
      ...codingSpec({
        binding: { backend: "pi", runtime },
        cwd,
        model: { provider: PROVIDER, id: MODEL },
      }),
      skillFilter: spec.skills,
      tools: spec.tools,
      ...(spec.reserve ? { toolReserve: spec.reserve } : {}),
    });
  /** The request the model is sent next, as the stub API kept it. */
  const served = async (session: Awaited<ReturnType<typeof open>>, prompt: string) => {
    const next = api.nextRequest();
    await session.prompt(prompt);
    const request = await next;
    return {
      system: JSON.stringify(request.body.system ?? ""),
      tools: (request.body.tools ?? []).map((tool) => tool.name),
    };
  };
  return { open, bound, served };
}

describe("a scoped crewmate's Pi conversation", () => {
  it("is served the one skill and the one tool group its task declared, and no other", async () => {
    const { open, bound, served } = await world();
    const declared = filterToolsByCapabilities(CREWMATE_TOOLS, ["forge"]);
    const reserve = bound.filter(
      (tool) =>
        !filterToolsByCapabilities(CREWMATE_TOOLS, ["forge"]).some((one) => one.name === tool.name),
    );
    const session = await open({
      tools: bindTools(declared, { ...crewmateToolDelegate(), cwd: "/" }),
      reserve: bindTools(
        CREWMATE_TOOLS.filter((tool) => !declared.includes(tool)),
        { ...crewmateToolDelegate(), cwd: "/" },
      ),
      skills: ["design"],
    });
    const read = await served(session, "Which way?");
    session.dispose();
    expect(read.system).toContain("<name>design</name>");
    expect(read.system).not.toContain("release");
    // The working copy's own instructions always load.
    expect(read.system).toContain("Rivets are counted in pairs.");
    expect(read.tools).toContain("show_merge_card");
    expect(read.tools).toContain("report");
    expect(read.tools).not.toContain("check_change");
    expect(read.tools).not.toContain("web_read");
    expect(reserve.length).toBeGreaterThan(0);
  });

  it("re-lists the same conversation's tools and skills when its task's set is corrected", async () => {
    const { open, bound, served } = await world();
    const first = filterToolsByCapabilities(CREWMATE_TOOLS, []);
    const session = await open({
      tools: bindTools(first, { ...crewmateToolDelegate(), cwd: "/" }),
      reserve: bindTools(
        CREWMATE_TOOLS.filter((tool) => !first.includes(tool)),
        { ...crewmateToolDelegate(), cwd: "/" },
      ),
      skills: ["design"],
    });
    const before = await served(session, "Which way?");
    expect(before.tools).not.toContain("check_change");
    const corrected = filterToolsByCapabilities(CREWMATE_TOOLS, ["workflow"]).map(
      (tool) => tool.name,
    );
    const serve = session.serveCapabilities;
    if (!serve) throw new Error("a Pi conversation re-lists its tools in place");
    expect(await serve.call(session, corrected, ["design", "release"])).toBe("live");
    const after = await served(session, "Now read the checks.");
    session.dispose();
    // The same conversation: the first prompt stays in what Pi sends.
    expect(after.tools).toContain("check_change");
    expect(after.tools).not.toContain("show_merge_card");
    expect(after.system).toContain("release");
    expect(bound.some((tool) => tool.name === "check_change")).toBe(true);
  });
});
