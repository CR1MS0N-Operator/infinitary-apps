import type { ForgeRepoRow } from "@shared/forges";
import { requestAbort } from "../../../session/requestLimit";
import { fetchWithin } from "../../api";
import { ForgeError } from "../../forge";

/**
 * The person's repositories on a GitHub host, newest updated first - the
 * `forge.repos` panel read. One conditional GET per GitHub host so a panel
 * that refreshes every few minutes spends no allowance when nothing moved.
 */

const REPOS_PER_HOST = 50;

type RepoJson = {
  full_name?: string;
  html_url?: string;
  description?: string | null;
  default_branch?: string | null;
  private?: boolean;
  archived?: boolean;
  fork?: boolean;
  open_issues_count?: number;
  pushed_at?: string | null;
  updated_at?: string | null;
};

export async function readRepoInventory(options: {
  host: string;
  token: string;
  apiBaseUrl: string;
  fetch?: typeof fetch;
}): Promise<ForgeRepoRow[]> {
  const fetcher = options.fetch ?? fetch;
  const base = options.apiBaseUrl.replace(/\/+$/, "");
  const url = `${base}/user/repos?sort=updated&direction=desc&per_page=${REPOS_PER_HOST}`;
  let response: Response;
  try {
    response = await fetchWithin(fetcher, 30_000, "GitHub", url, {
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
  if (response.status === 401)
    throw new ForgeError("sign-in", "GitHub answered 401 to GET /user/repos");
  if (!response.ok) {
    throw new ForgeError("transient", `GitHub answered ${response.status} to GET /user/repos`);
  }
  const body = (await response.json()) as unknown;
  if (!Array.isArray(body)) {
    throw new ForgeError("transient", "GitHub's repository list could not be read");
  }
  const rows: ForgeRepoRow[] = [];
  for (const item of body as RepoJson[]) {
    if (!item || typeof item.full_name !== "string" || item.full_name.length === 0) continue;
    const project = item.full_name.slice(0, 200);
    rows.push({
      host: options.host,
      project,
      url: (typeof item.html_url === "string" && item.html_url.length > 0
        ? item.html_url
        : `https://${options.host}/${project}`
      ).slice(0, 2000),
      description:
        typeof item.description === "string" && item.description.length > 0
          ? item.description.slice(0, 1000)
          : null,
      defaultBranch:
        typeof item.default_branch === "string" && item.default_branch.length > 0
          ? item.default_branch.slice(0, 200)
          : null,
      private: item.private === true,
      archived: item.archived === true,
      fork: item.fork === true,
      openIssuesCount:
        typeof item.open_issues_count === "number" &&
        Number.isFinite(item.open_issues_count) &&
        item.open_issues_count >= 0
          ? Math.trunc(item.open_issues_count)
          : 0,
      pushedAt: typeof item.pushed_at === "string" ? item.pushed_at.slice(0, 64) : null,
      updatedAt: typeof item.updated_at === "string" ? item.updated_at.slice(0, 64) : null,
    });
  }
  return rows;
}
