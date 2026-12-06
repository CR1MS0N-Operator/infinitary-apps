import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { HostCapabilities } from "@core/host";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  setup,
} from "../../../../../tests/helpers/crewHarness";
import { startHomeForges } from "../../homeForges";
import { ForgeSignInStore } from "../../signIns";
import { readForgeEvents } from "./events";
import { readRepoInventory } from "./repos";

fakeCrewTimersEachTest();

type RouteHandler = (req: IncomingMessage) => { status?: number; json: unknown };

const servers: ReturnType<typeof createServer>[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  while (servers.length > 0) {
    const server = servers.pop();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function startStub(routes: Record<string, RouteHandler>): Promise<{
  base: string;
  seen: { method: string; url: string; auth: string | undefined }[];
}> {
  const seen: { method: string; url: string; auth: string | undefined }[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const method = req.method ?? "GET";
    const fullUrl = req.url ?? "/";
    const pathOnly = fullUrl.split("?")[0] ?? "/";
    seen.push({ method, url: fullUrl, auth: req.headers.authorization });
    const handler = routes[`${method} ${fullUrl}`] ?? routes[`${method} ${pathOnly}`];
    if (!handler) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: "Not Found" }));
      return;
    }
    const answer = handler(req);
    res.writeHead(answer.status ?? 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(answer.json));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, seen };
}

describe("readRepoInventory (the forge.repos read)", () => {
  it("reads repository inventory with typed fields and bearer authorization", async () => {
    const { base, seen } = await startStub({
      "GET /user/repos": () => ({
        json: [
          {
            full_name: "octo/alpha",
            html_url: "https://github.com/octo/alpha",
            description: "Primary service",
            default_branch: "main",
            private: true,
            archived: false,
            fork: false,
            open_issues_count: 4,
            pushed_at: "2026-12-06T08:00:00Z",
            updated_at: "2026-12-06T08:10:00Z",
          },
          {
            full_name: "octo/legacy",
            html_url: "https://github.com/octo/legacy",
            description: "",
            default_branch: null,
            private: false,
            archived: true,
            fork: true,
            open_issues_count: 0,
            pushed_at: null,
            updated_at: "2026-11-01T00:00:00Z",
          },
        ],
      }),
    });

    const rows = await readRepoInventory({
      host: "github.com",
      token: "gho_disposable",
      apiBaseUrl: base,
    });

    expect(rows).toEqual([
      {
        host: "github.com",
        project: "octo/alpha",
        url: "https://github.com/octo/alpha",
        description: "Primary service",
        defaultBranch: "main",
        private: true,
        archived: false,
        fork: false,
        openIssuesCount: 4,
        pushedAt: "2026-12-06T08:00:00Z",
        updatedAt: "2026-12-06T08:10:00Z",
      },
      {
        host: "github.com",
        project: "octo/legacy",
        url: "https://github.com/octo/legacy",
        description: null,
        defaultBranch: null,
        private: false,
        archived: true,
        fork: true,
        openIssuesCount: 0,
        pushedAt: null,
        updatedAt: "2026-11-01T00:00:00Z",
      },
    ]);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      method: "GET",
      url: "/user/repos?sort=updated&direction=desc&per_page=50",
      auth: "Bearer gho_disposable",
    });
  });

  it("classifies 401 as sign-in failure and 500 as transient failure", async () => {
    const unauthorized = await startStub({
      "GET /user/repos": () => ({ status: 401, json: { message: "Bad credentials" } }),
    });
    await expect(
      readRepoInventory({ host: "github.com", token: "gho_bad", apiBaseUrl: unauthorized.base }),
    ).rejects.toMatchObject({ failure: "sign-in" });

    const broken = await startStub({
      "GET /user/repos": () => ({ status: 500, json: { message: "Server error" } }),
    });
    await expect(
      readRepoInventory({ host: "github.com", token: "gho_ok", apiBaseUrl: broken.base }),
    ).rejects.toMatchObject({ failure: "transient" });
  });
});

describe("readForgeEvents (the forge.events read)", () => {
  it("combines CI workflow runs and user activity events with mapped statuses", async () => {
    const { base } = await startStub({
      "GET /repos/octo/alpha/actions/runs": () => ({
        json: {
          workflow_runs: [
            {
              id: 101,
              name: "Verify",
              display_title: "feat: add reads",
              head_branch: "main",
              status: "completed",
              conclusion: "success",
              html_url: "https://github.com/octo/alpha/actions/runs/101",
              updated_at: "2026-12-06T08:20:00Z",
              actor: { login: "octo" },
            },
            {
              id: 102,
              name: "Lint",
              head_branch: "inf/fix",
              status: "completed",
              conclusion: "failure",
              html_url: "https://github.com/octo/alpha/actions/runs/102",
              updated_at: "2026-12-06T08:15:00Z",
              actor: { login: "octo" },
            },
            {
              id: 103,
              name: "Build",
              head_branch: "inf/wip",
              status: "in_progress",
              conclusion: null,
              html_url: "https://github.com/octo/alpha/actions/runs/103",
              updated_at: "2026-12-06T08:18:00Z",
              actor: { login: "octo" },
            },
            {
              id: 104,
              name: "Release",
              head_branch: "main",
              status: "completed",
              conclusion: "cancelled",
              html_url: "https://github.com/octo/alpha/actions/runs/104",
              updated_at: "2026-12-06T08:12:00Z",
              actor: { login: "octo" },
            },
          ],
        },
      }),
      "GET /users/octo/events": () => ({
        json: [
          {
            id: "ev-1",
            type: "PullRequestEvent",
            actor: { login: "octo" },
            repo: { name: "octo/alpha" },
            created_at: "2026-12-06T08:25:00Z",
            payload: {
              action: "opened",
              pull_request: {
                number: 12,
                title: "Add forge reads",
                html_url: "https://github.com/octo/alpha/pull/12",
              },
            },
          },
          {
            id: "ev-2",
            type: "PushEvent",
            actor: { login: "octo" },
            repo: { name: "octo/alpha" },
            created_at: "2026-12-06T08:10:00Z",
            payload: { ref: "refs/heads/main", size: 2 },
          },
        ],
      }),
    });

    const result = await readForgeEvents({
      host: "github.com",
      token: "gho_disposable",
      apiBaseUrl: base,
      login: "octo",
      projects: ["octo/alpha"],
    });

    expect(result.reachable).toBe(true);
    expect(result.events.map((row) => [row.id, row.kind, row.status, row.branch])).toEqual([
      ["ci:github.com:101", "ci", "passed", "main"],
      ["ci:github.com:102", "ci", "failed", "inf/fix"],
      ["ci:github.com:103", "ci", "pending", "inf/wip"],
      ["ci:github.com:104", "ci", "cancelled", "main"],
      ["event:github.com:ev-1", "activity", "none", null],
      ["event:github.com:ev-2", "activity", "none", "main"],
    ]);
    expect(result.events[4]).toMatchObject({
      title: "opened #12: Add forge reads",
      url: "https://github.com/octo/alpha/pull/12",
    });
    expect(result.events[5]).toMatchObject({
      title: "2 commits to main",
      url: "https://github.com/octo/alpha",
    });
  });

  it("tolerates 404 on a repo actions endpoint, marks reachable false on 500, and throws sign-in on 401", async () => {
    const partial = await startStub({
      "GET /repos/octo/missing/actions/runs": () => ({
        status: 404,
        json: { message: "Not Found" },
      }),
      "GET /users/octo/events": () => ({
        json: [
          {
            id: "ev-9",
            type: "ReleaseEvent",
            actor: { login: "octo" },
            repo: { name: "octo/alpha" },
            created_at: "2026-12-06T08:30:00Z",
            payload: {
              action: "published",
              release: {
                tag_name: "v1.0.0",
                html_url: "https://github.com/octo/alpha/releases/tag/v1.0.0",
              },
            },
          },
        ],
      }),
    });
    const okWith404 = await readForgeEvents({
      host: "github.com",
      token: "gho_ok",
      apiBaseUrl: partial.base,
      login: "octo",
      projects: ["octo/missing"],
    });
    expect(okWith404.reachable).toBe(true);
    expect(okWith404.events).toHaveLength(1);
    expect(okWith404.events[0]?.title).toBe("published v1.0.0");

    const failing = await startStub({
      "GET /users/octo/events": () => ({ status: 500, json: { message: "Server error" } }),
    });
    const unreachable = await readForgeEvents({
      host: "github.com",
      token: "gho_ok",
      apiBaseUrl: failing.base,
      login: "octo",
      projects: [],
    });
    expect(unreachable).toEqual({ events: [], reachable: false });

    const unauthorized = await startStub({
      "GET /users/octo/events": () => ({ status: 401, json: { message: "Bad credentials" } }),
    });
    await expect(
      readForgeEvents({
        host: "github.com",
        token: "gho_bad",
        apiBaseUrl: unauthorized.base,
        login: "octo",
        projects: [],
      }),
    ).rejects.toMatchObject({ failure: "sign-in" });
  });

  it("rejects empty event types or non-string repo names and marks reachable false on malformed payloads", async () => {
    const malformed = await startStub({
      "GET /repos/octo/alpha/actions/runs": () => ({ json: { unexpected: true } }),
      "GET /users/octo/events": () => ({
        json: [
          { id: "bad-1", type: "", repo: { name: "octo/alpha" } },
          { id: "bad-2", type: "PushEvent", repo: { name: 42 } },
          {
            id: "good-1",
            type: "PushEvent",
            actor: { login: "octo" },
            repo: { name: "octo/alpha" },
            created_at: "2026-12-06T08:30:00Z",
            payload: { ref: "refs/heads/main", size: 1 },
          },
        ],
      }),
    });
    const mixed = await readForgeEvents({
      host: "github.com",
      token: "gho_ok",
      apiBaseUrl: malformed.base,
      login: "octo",
      projects: ["octo/alpha"],
    });
    expect(mixed.reachable).toBe(false);
    expect(mixed.events.map((row) => row.id)).toEqual(["event:github.com:good-1"]);

    const nonArrayEvents = await startStub({
      "GET /users/octo/events": () => ({ json: { message: "not an array" } }),
    });
    expect(
      await readForgeEvents({
        host: "github.com",
        token: "gho_ok",
        apiBaseUrl: nonArrayEvents.base,
        login: "octo",
        projects: [],
      }),
    ).toEqual({ events: [], reachable: false });
  });
});

describe("HomeForges.repos and HomeForges.events wiring", () => {
  it("returns unsigned empty views, reads sorted GitHub repos and events, and handles 500 cleanly", async () => {
    let failNow = false;
    const { base } = await startStub({
      "GET /user/repos": () =>
        failNow
          ? { status: 500, json: { message: "down" } }
          : {
              json: [
                {
                  full_name: "octo/older",
                  html_url: "https://github.com/octo/older",
                  updated_at: "2026-12-05T00:00:00Z",
                },
                {
                  full_name: "octo/newest",
                  html_url: "https://github.com/octo/newest",
                  updated_at: "2026-12-06T08:00:00Z",
                },
              ],
            },
      "GET /repos/octo/newest/actions/runs": () =>
        failNow
          ? { status: 500, json: { message: "down" } }
          : {
              json: {
                workflow_runs: [
                  {
                    id: 500,
                    name: "CI",
                    head_branch: "main",
                    status: "completed",
                    conclusion: "success",
                    html_url: "https://github.com/octo/newest/actions/runs/500",
                    updated_at: "2026-12-06T08:05:00Z",
                  },
                ],
              },
            },
      "GET /users/octo/events": () =>
        failNow
          ? { status: 500, json: { message: "down" } }
          : {
              json: [
                {
                  id: "ev-10",
                  type: "IssuesEvent",
                  actor: { login: "octo" },
                  repo: { name: "octo/newest" },
                  created_at: "2026-12-06T08:10:00Z",
                  payload: {
                    action: "opened",
                    issue: {
                      number: 7,
                      title: "Track CI status",
                      html_url: "https://github.com/octo/newest/issues/7",
                    },
                  },
                },
              ],
            },
    });
    vi.stubEnv("INFINITARY_GITHUB_API_URL", base);

    const ctx = setup(fakeCrewmate());
    ctx.db
      .prepare(
        "INSERT INTO repos (id, path, name, added_at, setup_kind, origin, forge_kind, forge_host, delivery, autonomy, kind) VALUES ('repo-newest', '/fleet/newest', 'newest', 1, 'clone', 'https://github.com/octo/newest.git', 'github', 'github.com', 'direct-pr', 0, 'project')",
      )
      .run();
    const forges = startHomeForges({
      host: {
        app: { packaged: false, appDir: ctx.paths.fleetDir, resourcesDir: ctx.paths.fleetDir },
      } as unknown as Pick<HostCapabilities, "app">,
      paths: ctx.paths,
      repos: ctx.repos,
      namingRule: () => null,
      push: () => {},
    });

    expect(await forges.repos()).toEqual({ signedIn: false, reachable: true, repos: [] });
    expect(await forges.events()).toEqual({ signedIn: false, reachable: true, events: [] });

    new ForgeSignInStore(ctx.paths.forgesDir).write("github.com", {
      token: "gho_disposable",
      scopes: ["repo", "workflow"],
      login: "octo",
      createdAt: 1,
    });
    // Refresh in-memory sign-in view from store without network.
    const forgesSignedIn = startHomeForges({
      host: {
        app: { packaged: false, appDir: ctx.paths.fleetDir, resourcesDir: ctx.paths.fleetDir },
      } as unknown as Pick<HostCapabilities, "app">,
      paths: ctx.paths,
      repos: ctx.repos,
      namingRule: () => null,
      push: () => {},
    });

    const reposView = await forgesSignedIn.repos();
    expect(reposView.signedIn).toBe(true);
    expect(reposView.reachable).toBe(true);
    expect(reposView.repos.map((r) => r.project)).toEqual(["octo/newest", "octo/older"]);

    const eventsView = await forgesSignedIn.events();
    expect(eventsView.signedIn).toBe(true);
    expect(eventsView.reachable).toBe(true);
    expect(eventsView.events.map((e) => [e.id, e.kind, e.status])).toEqual([
      ["event:github.com:ev-10", "activity", "none"],
      ["ci:github.com:500", "ci", "passed"],
    ]);

    failNow = true;
    expect(await forgesSignedIn.repos()).toEqual({ signedIn: true, reachable: false, repos: [] });
    expect(await forgesSignedIn.events()).toEqual({ signedIn: true, reachable: false, events: [] });
  });
});
