import type { ForgeChangeRow } from "@shared/forges";
import { ForgeError } from "../../forge";
import { ForgejoClient, type ForgejoOptions } from "./client";

/**
 * The person's open pull requests on a Forgejo server, newest first, with
 * each one's commit statuses - the `forge.changes` panel read
 * (`docs/forge.md`). Forgejo has no cross-repository pull request listing,
 * so the read lists the person's repositories, then each one's open pull
 * requests, a few at a time; a read the server refuses or answers
 * unreadably fails the whole host, never a row's guess.
 */

type RepoJson = { full_name?: string };

type PullRequestJson = {
  number?: number;
  title?: string;
  draft?: boolean;
  updated_at?: string;
  html_url?: string;
  head?: { sha?: string };
};

type StatusJson = { status?: string; context?: string };

/** As many as GitHub's read shows. */
const SHOWN = 20;
/** Pages of repositories and pull requests read per repository. */
const REPO_PAGES = 3;
const PULLS_PER_REPO = 5;

function unreadable(place: string): ForgeError {
  return new ForgeError("refused", `${place} answered unreadably`);
}

export async function readForgejoOpenChanges(
  options: { host: string } & ForgejoOptions,
): Promise<ForgeChangeRow[]> {
  const client = new ForgejoClient(options.host, options);
  const repos: string[] = [];
  for (let page = 1; page <= REPO_PAGES; page++) {
    const read = await client.get<RepoJson[] | null>(`/user/repos?page=${page}&limit=50`);
    if (!Array.isArray(read)) throw unreadable(client.place);
    for (const repo of read)
      if (typeof repo.full_name === "string" && repo.full_name) repos.push(repo.full_name);
    if (read.length < 50) break;
  }
  const open: { project: string; request: PullRequestJson }[] = [];
  for (const project of repos) {
    const pulls = await client.get<PullRequestJson[] | null>(
      `/repos/${project}/pulls?state=open&limit=${PULLS_PER_REPO}`,
    );
    if (!Array.isArray(pulls)) throw unreadable(client.place);
    for (const request of pulls) open.push({ project, request });
  }
  const newest = open
    .filter(
      ({ request }) => typeof request.number === "number" && typeof request.title === "string",
    )
    .sort((a, b) => (b.request.updated_at ?? "").localeCompare(a.request.updated_at ?? ""))
    .slice(0, SHOWN);
  const rows: ForgeChangeRow[] = [];
  for (const { project, request } of newest) {
    const checks: { name: string; state: string }[] = [];
    if (typeof request.head?.sha === "string" && request.head.sha) {
      const statuses = await client.get<StatusJson[] | null>(
        `/repos/${project}/statuses/${request.head.sha}`,
      );
      if (!Array.isArray(statuses)) throw unreadable(client.place);
      const seen = new Set<string>();
      for (const status of statuses) {
        if (typeof status.context !== "string" || seen.has(status.context)) continue;
        seen.add(status.context);
        checks.push({ name: status.context, state: String(status.status ?? "pending") });
      }
    }
    rows.push({
      host: options.host,
      project,
      number: request.number as number,
      label: `#${request.number}`,
      title: request.title as string,
      draft: request.draft === true,
      updatedAt: typeof request.updated_at === "string" ? request.updated_at : null,
      url: typeof request.html_url === "string" ? request.html_url : "",
      checks:
        checks.length === 0
          ? "none"
          : checks.some((check) => check.state === "pending")
            ? "pending"
            : checks.some((check) => check.state === "failure" || check.state === "error")
              ? "failed"
              : "passed",
    });
  }
  return rows;
}
