import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forgeOf } from "@shared/forge";
import { ForgejoForge } from "./forgejoForge";

/**
 * The Forgejo forge against a local stand-in server speaking the server's
 * REST API: opens, reads and merges a pull request, reads its statuses,
 * and the origin kind parsing that binds a project to it.
 */

let server: Server;
let port: number;
let calls: { method: string; url: string; body: unknown }[];
let answers: Record<string, unknown>;

const HEAD = "a".repeat(40);

beforeEach(async () => {
  calls = [];
  answers = {
    "GET /repos/o/p": {
      default_branch: "main",
      full_name: "o/p",
      name: "p",
      html_url: "https://forgejo.example.com/o/p",
      clone_url: "https://forgejo.example.com/o/p.git",
      allow_merge_commits: true,
      allow_squash_commits: true,
      allow_rebase: false,
    },
    "GET /repos/o/p/branches/feature": { commit: { sha: HEAD } },
  };
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const key = `${request.method} ${request.url}`;
      calls.push({
        method: request.method ?? "",
        url: request.url ?? "",
        body: body ? JSON.parse(body) : undefined,
      });
      // Strip query strings for the answer lookup.
      const plain = key.split("?")[0] ?? key;
      const answer = answers[key] ?? answers[plain];
      if (answer === undefined) {
        response.writeHead(404, { "content-type": "application/json" });
        response.end(JSON.stringify({ message: "not found" }));
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(answer));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});

function forge() {
  return new ForgejoForge(
    { kind: "forgejo", host: "forgejo.example.com", owner: "o", name: "p", dir: "/tmp" },
    {
      token: async () => "token",
      apiBaseUrl: `http://127.0.0.1:${port}`,
      namingRule: () => null,
    },
  );
}

describe("the forge kind", () => {
  it("names a Forgejo host its kind once the app knows it", () => {
    expect(forgeOf("https://forgejo.example.com/o/p.git").kind).toBe("git");
    expect(forgeOf("https://codeberg.org/o/p.git").kind).toBe("forgejo");
  });
});

describe("the Forgejo forge", () => {
  it("opens a pull request and reads its head from the branch", async () => {
    answers["POST /repos/o/p/pulls"] = {
      number: 7,
      html_url: "https://forgejo.example.com/o/p/pulls/7",
    };
    const change = await forge().openChange({
      branch: "feature",
      title: "feat: add meters",
      body: "the story",
      base: "main",
    });
    expect(change).toMatchObject({ number: 7, branch: "feature", headSha: HEAD });
    const opened = calls.find((call) => call.method === "POST");
    expect(opened?.body).toMatchObject({
      head: "feature",
      base: "main",
      title: "feat: add meters",
      body: "the story",
    });
  });

  it("reads the pull request's mergeability as readiness", async () => {
    answers["GET /repos/o/p/pulls/7"] = {
      number: 7,
      state: "open",
      merged: false,
      mergeable: true,
      html_url: "https://forgejo.example.com/o/p/pulls/7",
      head: { ref: "feature", sha: HEAD },
      base: { ref: "main" },
    };
    const pull = await forge().pull(7);
    expect(pull).toMatchObject({ readiness: "clean", headSha: HEAD, base: "main" });
  });

  it("reads the newest status per context as the change's checks", async () => {
    answers["GET /repos/o/p/statuses/" + HEAD] = [
      { context: "tests", status: "success", target_url: "https://ci/1", description: "passed" },
      { context: "tests", status: "pending" },
      { context: "lint", status: "pending" },
    ];
    const checks = await forge().checks({
      number: 7,
      url: null,
      branch: "feature",
      headSha: HEAD,
    });
    expect(checks.items).toEqual([
      { name: "tests", state: "success", link: "https://ci/1", detail: "passed" },
      { name: "lint", state: "pending" },
    ]);
  });

  it("merges pinned to the checked head, in the merge style the project allows", async () => {
    answers["POST /repos/o/p/pulls/7/merge"] = {};
    answers["GET /repos/o/p/pulls/7"] = {
      number: 7,
      state: "closed",
      merged: true,
      merge_commit_sha: "b".repeat(40),
      head: { ref: "feature", sha: HEAD },
      base: { ref: "main" },
    };
    const answer = await forge().putIn(
      { number: 7, url: null, branch: "feature", headSha: HEAD, title: "feat: add meters" },
      HEAD,
      "squash",
    );
    const sent = calls.find((call) => call.url.endsWith("/merge"));
    expect(sent?.body).toMatchObject({ Do: "squash", head_commit_id: HEAD });
    expect(answer).toMatchObject({ sha: "b".repeat(40) });
  });

  it("reads the merge strategies the repository allows, never assumed", async () => {
    const ways = await forge().mergeWays();
    expect(ways).toEqual({ merge: true, squash: true, rebase: false });
  });

  it("refuses a merge sent with no strategy read", async () => {
    await expect(
      forge().putIn(
        { number: 7, url: null, branch: "feature", headSha: HEAD, title: "t" },
        HEAD,
        undefined,
      ),
    ).rejects.toMatchObject({ failure: "refused", beforeSend: true });
    expect(calls.some((call) => call.url.endsWith("/merge"))).toBe(false);
  });

  it("signs in with the token as the server's user", async () => {
    answers["GET /user"] = { login: "crimson" };
    const { createForgejoServer } = await import("./signIn");
    const server = createForgejoServer({ apiBaseFor: () => `http://127.0.0.1:${port}` });
    const who = await server.signIn("forgejo.example.com").whoAmI("token");
    expect(who).toMatchObject({ state: "ok", login: "crimson" });
  });
});
