import type { ForgeEventRow } from "@shared/forges";
import { requestAbort } from "../../../session/requestLimit";
import { fetchWithin } from "../../api";
import { ForgeError } from "../../forge";

/**
 * Recent CI workflow runs (for managed repositories on the host) and account
 * activity events on a GitHub host, newest first - the `forge.events` panel
 * read. Uses conditional GETs so unchanged refreshes spend no allowance.
 */

const RUNS_PER_REPO = 5;
const USER_EVENTS_PER_HOST = 30;
const MAX_PROJECTS_PER_HOST = 5;

type WorkflowRunJson = {
  id?: number;
  name?: string | null;
  display_title?: string | null;
  head_branch?: string | null;
  status?: string | null;
  conclusion?: string | null;
  html_url?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
  actor?: { login?: string | null } | null;
};

type UserEventJson = {
  id?: string | number;
  type?: string;
  actor?: { login?: string | null } | null;
  repo?: { name?: string | null } | null;
  created_at?: string | null;
  payload?: {
    action?: string;
    ref?: string;
    ref_type?: string;
    size?: number;
    pull_request?: { number?: number; title?: string; html_url?: string };
    issue?: { number?: number; title?: string; html_url?: string };
    comment?: { html_url?: string };
    release?: { tag_name?: string; name?: string; html_url?: string };
  };
};

function ciStatusOf(
  status: string | null | undefined,
  conclusion: string | null | undefined,
): ForgeEventRow["status"] {
  if (status !== "completed") return "pending";
  if (conclusion === "success" || conclusion === "neutral" || conclusion === "skipped") {
    return "passed";
  }
  if (conclusion === "cancelled") return "cancelled";
  if (conclusion) return "failed";
  return "none";
}

function stripHeads(ref: string | undefined): string | null {
  if (!ref) return null;
  return ref.replace(/^refs\/heads\//, "").slice(0, 256) || null;
}

function eventTitleAndUrl(
  host: string,
  project: string,
  event: UserEventJson,
): { title: string; url: string; branch: string | null } {
  // i18n-exempt: host event type fallback
  const type = event.type ?? "Event";
  const payload = event.payload ?? {};
  const repoUrl = `https://${host}/${project}`;
  if (type === "PullRequestEvent" && payload.pull_request) {
    // i18n-exempt: raw host event summary consumed by panels
    const num = payload.pull_request.number ? `#${payload.pull_request.number}` : "pull request";
    const action = payload.action ? `${payload.action} ` : "";
    const subject = payload.pull_request.title ? `: ${payload.pull_request.title}` : "";
    return {
      title: `${action}${num}${subject}`.slice(0, 1000),
      url: (payload.pull_request.html_url ?? repoUrl).slice(0, 2000),
      branch: null,
    };
  }
  if (type === "IssuesEvent" && payload.issue) {
    const num = payload.issue.number ? `#${payload.issue.number}` : "issue";
    const action = payload.action ? `${payload.action} ` : "";
    const subject = payload.issue.title ? `: ${payload.issue.title}` : "";
    return {
      title: `${action}${num}${subject}`.slice(0, 1000),
      url: (payload.issue.html_url ?? repoUrl).slice(0, 2000),
      branch: null,
    };
  }
  if (type === "IssueCommentEvent" && payload.issue) {
    const num = payload.issue.number ? `#${payload.issue.number}` : "thread";
    return {
      // i18n-exempt: raw host event summary consumed by panels
      title: `commented on ${num}${payload.issue.title ? `: ${payload.issue.title}` : ""}`.slice(
        0,
        1000,
      ),
      url: (payload.comment?.html_url ?? payload.issue.html_url ?? repoUrl).slice(0, 2000),
      branch: null,
    };
  }
  if (type === "PushEvent") {
    const branch = stripHeads(payload.ref);
    const count =
      typeof payload.size === "number" && payload.size > 0
        ? `${payload.size} commit${payload.size === 1 ? "" : "s"}`
        : "pushed";
    return {
      title: `${count}${branch ? ` to ${branch}` : ""}`.slice(0, 1000),
      url: repoUrl.slice(0, 2000),
      branch,
    };
  }
  if (type === "ReleaseEvent" && payload.release) {
    const tag = payload.release.tag_name ?? payload.release.name ?? "release";
    const action = payload.action ? `${payload.action} ` : "";
    return {
      title: `${action}${tag}`.slice(0, 1000),
      url: (payload.release.html_url ?? repoUrl).slice(0, 2000),
      branch: null,
    };
  }
  const branch = stripHeads(payload.ref);
  return {
    title: `${type}${branch ? ` (${branch})` : ""}`.slice(0, 1000),
    url: repoUrl.slice(0, 2000),
    branch,
  };
}

async function githubGetJson(options: {
  fetcher: typeof fetch;
  url: string;
  pathLabel: string;
  token: string;
  allowNotFoundOrForbidden?: boolean;
}): Promise<unknown | null> {
  let response: Response;
  try {
    response = await fetchWithin(options.fetcher, 30_000, "GitHub", options.url, {
      method: "GET",
      headers: {
        // i18n-exempt: HTTP Authorization header
        Authorization: `Bearer ${options.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      ...requestAbort(),
    });
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : String(caught);
    throw new ForgeError("transient", `could not reach GitHub: ${message}`);
  }
  if (response.status === 401) {
    throw new ForgeError("sign-in", `GitHub answered 401 to GET ${options.pathLabel}`);
  }
  if (options.allowNotFoundOrForbidden && (response.status === 404 || response.status === 403)) {
    return null;
  }
  if (!response.ok) {
    throw new ForgeError(
      "transient",
      `GitHub answered ${response.status} to GET ${options.pathLabel}`,
    );
  }
  return response.json();
}

export async function readForgeEvents(options: {
  host: string;
  token: string;
  apiBaseUrl: string;
  login: string | null;
  projects: readonly string[];
  fetch?: typeof fetch;
}): Promise<{ events: ForgeEventRow[]; reachable: boolean }> {
  const fetcher = options.fetch ?? fetch;
  const base = options.apiBaseUrl.replace(/\/+$/, "");
  const rows: ForgeEventRow[] = [];
  let reachable = true;

  const uniqueProjects = [...new Set(options.projects)].slice(0, MAX_PROJECTS_PER_HOST);
  for (const project of uniqueProjects) {
    const [owner, name, ...extra] = project.split("/");
    if (!owner || !name || extra.length > 0) continue;
    const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/actions/runs`;
    try {
      const body = (await githubGetJson({
        fetcher,
        url: `${base}${path}?per_page=${RUNS_PER_REPO}`,
        pathLabel: path,
        token: options.token,
        allowNotFoundOrForbidden: true,
      })) as { workflow_runs?: WorkflowRunJson[] } | null;
      if (body === null) continue;
      if (typeof body !== "object" || !Array.isArray(body.workflow_runs)) {
        reachable = false;
        continue;
      }
      for (const run of body.workflow_runs) {
        if (typeof run?.id !== "number") continue;
        rows.push({
          id: `ci:${options.host}:${run.id}`.slice(0, 128),
          host: options.host,
          project: project.slice(0, 200),
          kind: "ci",
          type: "workflow_run",
          // i18n-exempt: raw host workflow title fallback
          title: (run.display_title || run.name || "Workflow run").slice(0, 1000),
          actor: typeof run.actor?.login === "string" ? run.actor.login.slice(0, 200) : null,
          branch: typeof run.head_branch === "string" ? run.head_branch.slice(0, 256) : null,
          status: ciStatusOf(run.status, run.conclusion),
          url: (run.html_url ?? `https://${options.host}/${project}/actions/runs/${run.id}`).slice(
            0,
            2000,
          ),
          occurredAt: (run.updated_at ?? run.created_at ?? null)?.slice(0, 64) ?? null,
        });
      }
    } catch (caught) {
      if (caught instanceof ForgeError && caught.failure === "sign-in") throw caught;
      reachable = false;
    }
  }

  if (options.login) {
    const path = `/users/${encodeURIComponent(options.login)}/events`;
    try {
      const body = await githubGetJson({
        fetcher,
        url: `${base}${path}?per_page=${USER_EVENTS_PER_HOST}`,
        pathLabel: path,
        token: options.token,
      });
      if (!Array.isArray(body)) {
        reachable = false;
      } else {
        for (const ev of body as UserEventJson[]) {
          if (
            !ev ||
            ev.id == null ||
            String(ev.id).length === 0 ||
            typeof ev.type !== "string" ||
            ev.type.length === 0 ||
            typeof ev.repo?.name !== "string" ||
            ev.repo.name.length === 0
          ) {
            continue;
          }
          const project = ev.repo.name.slice(0, 200);
          const { title, url, branch } = eventTitleAndUrl(options.host, project, ev);
          rows.push({
            id: `event:${options.host}:${String(ev.id)}`.slice(0, 128),
            host: options.host,
            project,
            kind: "activity",
            type: ev.type.slice(0, 128),
            title,
            actor: typeof ev.actor?.login === "string" ? ev.actor.login.slice(0, 200) : null,
            branch,
            status: "none",
            url,
            occurredAt: typeof ev.created_at === "string" ? ev.created_at.slice(0, 64) : null,
          });
        }
      }
    } catch (caught) {
      if (caught instanceof ForgeError && caught.failure === "sign-in") throw caught;
      reachable = false;
    }
  }

  return { events: rows, reachable };
}
