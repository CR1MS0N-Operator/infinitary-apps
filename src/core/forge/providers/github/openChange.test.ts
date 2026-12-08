import { describe, expect, it } from "vitest";
import { stub } from "../../../../../tests/helpers/githubForgeStub";

/**
 * Opening a pull request through the GitHub forge, against a local stub of
 * GitHub's API: the create request's answer, and which refusal a person is
 * given when GitHub will not open it.
 */

describe("GitHubForge.openChange", () => {
  // GitHub answers a write its sign-in may only read with the same 404 as a ref it
  // cannot resolve, so a relayed 404 sent the crew to push a branch already pushed.
  it("names a sign-in that may only read when GitHub answers 404 to opening the pull request", async () => {
    const { forge, seen } = await stub({
      "GET /repos/octo/meter": () => ({
        json: {
          default_branch: "main",
          permissions: { admin: false, push: false, pull: true },
        },
      }),
      "POST /repos/octo/meter/pulls": () => ({
        status: 404,
        json: { message: "Not Found" },
      }),
    });
    const caught = await forge
      .openChange({ branch: "fm/task-1", title: "Fix", body: "Why" })
      .then(() => null)
      .catch((error: unknown) => error);
    expect(caught).toMatchObject({
      name: "ForgeWriteError",
      outcome: "failed",
      failure: "permission",
    });
    expect((caught as Error).message).toContain("Nothing was written");
    expect((caught as Error).message).toContain("may read octo/meter but not write to it");
    expect((caught as Error).message).toContain("permissions.push is false");
    // The permission is read after the refusal, from the repository's own answer.
    expect(seen.map((request) => `${request.method} ${request.url}`)).toEqual([
      "GET /repos/octo/meter",
      "POST /repos/octo/meter/pulls",
      "GET /repos/octo/meter",
    ]);
  });

  it("keeps GitHub's 404 for a sign-in that may write, where a missing branch is the cause", async () => {
    const { forge, seen } = await stub({
      "GET /repos/octo/meter": () => ({
        json: {
          default_branch: "main",
          permissions: { admin: false, push: true, pull: true },
        },
      }),
      "POST /repos/octo/meter/pulls": () => ({
        status: 404,
        json: { message: "Not Found" },
      }),
    });
    const caught = await forge
      .openChange({ branch: "fm/task-1", title: "Fix", body: "Why" })
      .then(() => null)
      .catch((error: unknown) => error);
    expect(caught).toMatchObject({
      name: "ForgeWriteError",
      outcome: "failed",
      failure: "refused",
    });
    expect((caught as Error).message).toBe(
      "GitHub answered 404 when opening the pull request. Nothing was written. Not Found",
    );
    expect(seen.filter((request) => request.method === "POST")).toHaveLength(1);
  });
});
