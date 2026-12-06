import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  customChatCall,
  customChatText,
  sendCustomStream,
} from "../../../tests/helpers/customApiDialect";
import { AccountVault } from "./accountVault";
import { input, vault, vaults } from "./customApiAccountsFixture";
import { CustomApiError } from "./customApiPolicy";
import { customRetryAfterMs } from "./customApiTransport";

// INF-8364's plan, part 2: a custom connection's models are checked several at
// once; a refusal for rate limits says how long to wait, and the check waits
// that long before it tries the model once more.

const MODELS = [
  { id: "alpha", context: 65536, output: 1024 },
  { id: "beta", context: 65536, output: 1024 },
  { id: "gamma", context: 65536, output: 1024 },
];

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

/**
 * A model server that answers the check's requests, refusing a model's next
 * request for rate limits once when told to, and holding answers while `held`.
 */
async function server() {
  const requests: { model: string; at: number; inFlight: number }[] = [];
  const waiting: (() => void)[] = [];
  let held = false;
  let inFlight = 0;
  let refuse: { model: string; retryAfter: string } | undefined;
  const listener = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}") as Record<string, unknown>;
    const model = String(body.model);
    inFlight += 1;
    requests.push({ model, at: Date.now(), inFlight });
    try {
      if (refuse?.model === model) {
        const { retryAfter } = refuse;
        refuse = undefined;
        res.writeHead(429, { "Retry-After": retryAfter });
        res.end("slow down");
        return;
      }
      if (held) await new Promise<void>((resolve) => waiting.push(resolve));
      // Each answer takes a moment, as a real server's does, so checks sent together overlap here.
      else await new Promise((resolve) => setTimeout(resolve, 20));
      const transcript = JSON.stringify(body);
      sendCustomStream(
        res,
        transcript.includes('"role":"tool"') || transcript.includes("data:image/png;base64,")
          ? customChatText("FIRSTMATE_CUSTOM_API_OK")
          : customChatCall("firstmate_echo", '{"text":"FIRSTMATE_CUSTOM_API_OK"}'),
      );
    } finally {
      inFlight -= 1;
    }
  });
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  servers.push(listener);
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Missing server address");
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests,
    hold: () => {
      held = true;
    },
    release: () => {
      held = false;
      for (const resolve of waiting.splice(0)) resolve();
    },
    waitingCount: () => waiting.length,
    refuseOnce: (model: string, retryAfter: string) => {
      refuse = { model, retryAfter };
    },
  };
}

async function until(test: () => boolean) {
  for (let i = 0; i < 400 && !test(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(test()).toBe(true);
}

/** A saved connection whose checks an earlier release made, so they no longer count. */
async function savedWithOldChecks(baseUrl: string) {
  const first = vault();
  const draft = first.vault.customPrepare({ ...input(baseUrl), models: MODELS });
  for (const model of MODELS) await first.vault.customCheck(draft.draftId ?? "", model.id);
  const account = await first.vault.customSave(draft.draftId ?? "", false);
  const target = join(first.paths.accountsDir, account.providerId, account.id, "custom-auth.json");
  const saved = JSON.parse(readFileSync(target, "utf8"));
  for (const proof of Object.values(saved.proofs) as { profile: string }[])
    proof.profile = "text-tools-usage-v2";
  writeFileSync(target, JSON.stringify(saved));
  const restarted = AccountVault.create(first.paths);
  vaults.push(restarted);
  return { restarted, account };
}

it("checks several models of one draft at once, and Save waits for every check", async () => {
  const api = await server();
  const world = vault();
  const draft = world.vault.customPrepare({ ...input(api.baseUrl), models: MODELS });
  const draftId = draft.draftId ?? "";
  api.hold();
  const alpha = world.vault.customCheck(draftId, "alpha");
  const beta = world.vault.customCheck(draftId, "beta");
  await until(() => api.waitingCount() === 2);
  expect(new Set(api.requests.map((request) => request.model))).toEqual(new Set(["alpha", "beta"]));
  await expect(world.vault.customCheck(draftId, "alpha")).rejects.toThrow(
    "This model's check is already running.",
  );
  await expect(world.vault.customSave(draftId, false)).rejects.toThrow(
    "Wait for the connection check or cancel it.",
  );
  api.release();
  const views = await Promise.all([alpha, beta]);
  expect(views.at(-1)?.models.map(({ id, state }) => ({ id, state }))).toEqual([
    { id: "alpha", state: "checked" },
    { id: "beta", state: "checked" },
    { id: "gamma", state: "untested" },
  ]);
});

it("tells the form how long a refusal for rate limits asked to wait", async () => {
  const api = await server();
  api.refuseOnce("alpha", "7");
  const world = vault();
  const draft = world.vault.customPrepare({ ...input(api.baseUrl), models: MODELS });
  const view = await world.vault.customCheck(draft.draftId ?? "", "alpha");
  expect(view.models[0]).toMatchObject({
    id: "alpha",
    checked: false,
    category: "rate-limit",
    status: 429,
    retryAfterMs: 7_000,
    failure: new CustomApiError("rate-limit").message,
  });
});

it("reads Retry-After as whole seconds or a date to come, and nothing else", () => {
  const now = Date.parse("2026-12-02T10:00:00Z");
  expect(customRetryAfterMs("120", now)).toBe(120_000);
  expect(customRetryAfterMs(" 0 ", now)).toBe(0);
  expect(customRetryAfterMs("Wed, 02 Dec 2026 10:00:05 GMT", now)).toBe(5_000);
  expect(customRetryAfterMs("Wed, 02 Dec 2026 09:59:00 GMT", now)).toBeUndefined();
  expect(customRetryAfterMs("1.5", now)).toBeUndefined();
  expect(customRetryAfterMs("soon", now)).toBeUndefined();
  expect(customRetryAfterMs(undefined, now)).toBeUndefined();
});

it("checks a saved connection's models one at a time at an address on this computer", async () => {
  const api = await server();
  const { restarted, account } = await savedWithOldChecks(api.baseUrl);
  const before = api.requests.length;
  const checked = await restarted.customRecheck(account.id);
  expect(checked.models.every((model) => model.state === "checked")).toBe(true);
  const sent = api.requests.slice(before);
  expect(sent.length).toBeGreaterThanOrEqual(MODELS.length * 2);
  expect(Math.max(...sent.map((request) => request.inFlight))).toBe(1);
});

it("waits out a refusal for rate limits in a saved connection's fresh check, then checks that model once more", async () => {
  const api = await server();
  const { restarted, account } = await savedWithOldChecks(api.baseUrl);
  api.refuseOnce("beta", "1");
  const before = api.requests.length;
  const checked = await restarted.customRecheck(account.id);
  expect(checked.models.map(({ id, state }) => ({ id, state }))).toEqual([
    { id: "alpha", state: "checked" },
    { id: "beta", state: "checked" },
    { id: "gamma", state: "checked" },
  ]);
  const beta = api.requests.slice(before).filter((request) => request.model === "beta");
  const [refusal, retried] = beta;
  if (!refusal || !retried) throw new Error("beta was not tried again");
  expect(retried.at - refusal.at).toBeGreaterThanOrEqual(1_000);
});
