import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { writeMockClaudeClient } from "../../../tests/e2e/mockClaudeClient";
import {
  type StubApi,
  startStubApi,
  writeAnthropicError,
} from "../../../tests/helpers/anthropicDialect";
import { crewmateToolDelegate } from "../../../tests/helpers/crewmateToolDelegate";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { crewmateSessionSpec } from "../orchestrator/crewSession";
import { appPathsFor } from "../paths";
import { LOCAL_MACHINE_ID, type SessionEvent } from "../session/session";
import { SessionRecordStore } from "../storage/sessionRecordStore";
import { resolveClaudeExecutable } from "./claudeCli";
import { CLAUDE_MODEL_PROVIDER } from "./claudeQueryCore";
import { resetStoreLeasesForTest } from "./claudeStoreLease";
import { createClaudeSessionFactory } from "./session";

// One boxed client turn each, like the sibling real-client cases, which hold
// 15 s from the hosted Linux check machine's measure; these keep theirs.
vi.setConfig({ testTimeout: 15_000 });

/**
 * What the real Claude client says when it finds no login, and when the API
 * refuses one, read through the product's own session. The client is boxed
 * by the e2e stub in a throwaway HOME, with a Keychain shim on a Mac that
 * answers every lookup as an item that is not there, and its only address
 * is the local stub API: no credential is read and nothing reaches the
 * network.
 *
 * A client that cannot reach its Keychain at all (macOS refusing the
 * lookup) answers exactly as one that finds nothing there, so the session
 * cannot tell the two apart; it hands the account's store a re-read instead
 * of recording a sign-out (docs/quota.md, "Typed cut-offs").
 */

const MODEL = "claude-haiku-4-5";
const ACCOUNT = "acct_claude_login";

let api: StubApi;

beforeAll(async () => {
  api = await startStubApi();
});

afterAll(async () => {
  await api.close();
});

const stores: SessionRecordStore[] = [];

afterEach(async () => {
  resetStoreLeasesForTest();
  await Promise.all(stores.splice(0).map((store) => store.flushed()));
});

function boxedCrewmate(credential: "settings" | "subscription") {
  const home = scratchDir("infinitary-claude-login-home-");
  const client = resolveClaudeExecutable();
  const stub = writeMockClaudeClient(home, {
    turns: { baseUrl: api.url, credential, maxRetries: 0, ...(client ? { client } : {}) },
  });
  const env = { PATH: process.env.PATH ?? "", HOME: home, INFINITARY_CLAUDE_CLI: stub };
  const missing: string[] = [];
  const factory = createClaudeSessionFactory({
    configDir: join(home, ".claude"),
    env: () => env,
    clock: { now: () => Date.now(), register: () => () => {} },
    log: () => {},
    records: (dir) => {
      const store = new SessionRecordStore(dir);
      stores.push(store);
      return store;
    },
    // A client with no login of its own still has only the stub to ask.
    accessSettings: async () => ({ env: { ANTHROPIC_BASE_URL: api.url } }),
    onLoginMissing: (accountId) => missing.push(accountId),
  });
  const spec = crewmateSessionSpec(
    appPathsFor(scratchDir("infinitary-claude-login-app-")),
    {
      ...crewmateToolDelegate(),
      machineId: LOCAL_MACHINE_ID,
      cwd: home,
      model: { provider: CLAUDE_MODEL_PROVIDER, id: MODEL },
    },
    { backend: "claude", accountId: ACCOUNT },
  );
  return { factory, spec, missing };
}

async function oneTurn(crewmate: ReturnType<typeof boxedCrewmate>) {
  const session = await crewmate.factory.open(crewmate.spec);
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  await session.prompt("Say aye.");
  session.dispose();
  await session.closed();
  return events.filter((event) => event.type === "turn_failed");
}

describe("a Claude client's own word on its login", () => {
  it("fails the turn and asks the account's store, never recording a sign-out, when the client finds no login", async () => {
    const crewmate = boxedCrewmate("settings");
    const from = api.requests.length;

    const failed = await oneTurn(crewmate);

    expect(api.requests.length, "the client sent the API no turn").toBe(from);
    expect(failed).toHaveLength(1);
    expect(failed[0]).not.toHaveProperty("cutOff");
    expect(crewmate.missing).toEqual([ACCOUNT]);
  });

  it("records the sign-out the API's 401 proves, whatever the client's words", async () => {
    const crewmate = boxedCrewmate("subscription");
    api.answer((_request, res) =>
      writeAnthropicError(res, 401, { type: "authentication_error", message: "invalid token" }),
    );
    const from = api.requests.length;

    const failed = await oneTurn(crewmate);

    expect(
      api.requests.length,
      "the client sent its turn, and the API refused its login",
    ).toBeGreaterThan(from);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ cutOff: { class: "signed_out" } });
    expect(crewmate.missing).toEqual([]);
  });
});
