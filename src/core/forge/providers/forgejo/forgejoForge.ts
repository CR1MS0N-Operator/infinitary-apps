import type { MergeWay, MergeWays } from "@shared/batches";
import { forgePlace } from "@shared/forge";
import { notSignedInText } from "@shared/forges";
import type { NamingRule } from "@shared/runbooks";
import { requireNamed } from "../../../workspace/naming";
import {
  type Forge,
  ForgeBaseMoved,
  type ForgeChange,
  type ForgeChecks,
  ForgeError,
  type ForgeLocation,
  type ForgeProject,
  type ForgePull,
  type ForgePullComment,
  type ForgeReadiness,
  isFullCommitId,
  type MergeAnswer,
} from "../../forge";
import { ForgejoClient, type ForgejoOptions } from "./client";

/**
 * A Forgejo (or compatible Gitea) server (`docs/forge.md`, "Forgejo"):
 * pull requests over the server's REST API with the token the person made
 * there. Forgejo's merge carries the pull request's head version
 * (`head_commit_id`), so merges pin like GitHub's; its checks are the
 * commit statuses on the head, which Forgejo Actions and outside services
 * post. The composition root binds every repository on a known Forgejo
 * host to one of these.
 */

export type ForgejoForgeOptions = ForgejoOptions & {
  namingRule: () => NamingRule | null;
};

type PullRequestJson = {
  number?: number;
  title?: string;
  body?: string | null;
  state?: string;
  draft?: boolean;
  merged?: boolean;
  mergeable?: boolean | null;
  merge_commit_sha?: string | null;
  html_url?: string;
  updated_at?: string;
  head?: { ref?: string; sha?: string; repo?: { full_name?: string; id?: number } | null };
  base?: { ref?: string };
};

type StatusJson = {
  id?: number;
  status?: string;
  context?: string;
  description?: string | null;
  target_url?: string | null;
  created_at?: string;
  updated_at?: string;
};

type RepoJson = {
  id?: number;
  name?: string;
  full_name?: string;
  html_url?: string;
  clone_url?: string;
  default_branch?: string;
  private?: boolean;
  updated_at?: string;
  owner?: { login?: string };
};

function projectOf(repo: RepoJson): ForgeProject {
  return {
    fullName: typeof repo.full_name === "string" ? repo.full_name : "",
    cloneUrl:
      typeof repo.clone_url === "string"
        ? repo.clone_url
        : typeof repo.html_url === "string"
          ? `${repo.html_url}.git`
          : "",
    url: typeof repo.html_url === "string" ? repo.html_url : null,
    updatedAt: typeof repo.updated_at === "string" ? repo.updated_at : null,
    private: repo.private === true,
  };
}

function numbered(change: ForgeChange, place: string | null): number {
  if (!change.number)
    throw new ForgeError("refused", `${place ?? "the server"} named no number for that change`);
  return change.number;
}

/** Forgejo names each merge style in lower case, or `manually-merged`. */
const MERGE_STYLE: Record<MergeWay, string> = {
  merge: "merge",
  squash: "squash",
  rebase: "rebase",
};

/** A pull request as the interface carries it. */
function pullOf(json: PullRequestJson, fallback: ForgePull): ForgePull {
  const readiness: ForgeReadiness =
    json.draft === true
      ? "draft"
      : json.mergeable === true
        ? "clean"
        : json.mergeable === false
          ? "blocked"
          : "computing";
  return {
    ...fallback,
    url: typeof json.html_url === "string" ? json.html_url : fallback.url,
    state: json.state === "open" ? "open" : "closed",
    merged: json.merged === true,
    ...(typeof json.merge_commit_sha === "string" && json.merge_commit_sha
      ? { mergedSha: json.merge_commit_sha }
      : {}),
    ...(typeof json.updated_at === "string" ? { updatedAt: json.updated_at } : {}),
    headSha: typeof json.head?.sha === "string" ? json.head.sha : fallback.headSha,
    base: typeof json.base?.ref === "string" ? json.base.ref : fallback.base,
    branch: typeof json.head?.ref === "string" ? json.head.ref : fallback.branch,
    title: typeof json.title === "string" ? json.title : fallback.title,
    ...(typeof json.head?.repo?.full_name === "string"
      ? { headRepo: json.head.repo.full_name }
      : {}),
    ...(typeof json.head?.repo?.id === "number" ? { headRepoId: json.head.repo.id } : {}),
    readiness,
    mergeable: typeof json.mergeable === "boolean" ? json.mergeable : null,
  };
}

export class ForgejoForge implements Forge {
  readonly kind = "forgejo" as const;
  readonly host: string | null;
  readonly place: string | null;
  /** Commit statuses exist on every Forgejo server. */
  readonly hasChecks = true;
  private readonly client: ForgejoClient;

  constructor(
    private readonly location: ForgeLocation,
    options: ForgejoForgeOptions,
  ) {
    this.host = location.host;
    this.place = forgePlace(location);
    this.client = new ForgejoClient(location.host ?? "", options);
    this.options = options;
  }

  private readonly options: ForgejoForgeOptions;

  private repoPath(): string {
    return `/repos/${encodeURIComponent(this.location.owner ?? "")}/${encodeURIComponent(this.location.name ?? "")}`;
  }

  async listProjects(): Promise<ForgeProject[]> {
    return (await this.listProjectsPaged()).projects;
  }

  async listProjectsPaged(): Promise<{ projects: ForgeProject[]; complete: boolean }> {
    const projects: ForgeProject[] = [];
    for (let page = 1; page <= 5; page++) {
      const read = await this.client.get<RepoJson[] | null>(
        `/user/repos?page=${page}&limit=50`,
      );
      if (!Array.isArray(read)) throw new ForgeError("refused", `${this.place} answered unreadably`);
      for (const repo of read) {
        if (typeof repo.full_name !== "string" || typeof repo.name !== "string") continue;
        projects.push(projectOf(repo));
      }
      if (read.length < 50) return { projects, complete: true };
    }
    return { projects, complete: false };
  }

  async findProject(fullName: string): Promise<ForgeProject | null> {
    try {
      const repo = await this.client.get<RepoJson | null>(`/repos/${fullName}`);
      if (typeof repo?.full_name !== "string" || typeof repo.name !== "string") return null;
      return projectOf(repo);
    } catch (caught) {
      if (caught instanceof ForgeError && caught.failure === "not-found") return null;
      throw caught;
    }
  }

  async defaultBranch(): Promise<string> {
    const repo = await this.client.get<RepoJson | null>(this.repoPath());
    if (typeof repo?.default_branch !== "string" || !repo.default_branch)
      throw new ForgeError("refused", `${this.place} named no default branch`);
    return repo.default_branch;
  }

  async openChange(input: {
    branch: string;
    title: string;
    body: string;
    draft?: boolean;
    base?: string;
    source?: string;
  }): Promise<ForgeChange> {
    const created = await this.client.post<PullRequestJson | null>(`${this.repoPath()}/pulls`, {
      head: input.branch,
      base: input.base ?? (await this.defaultBranch()),
      title: input.title,
      body: input.body,
    });
    if (!created) throw new ForgeError("refused", `${this.place} answered with no pull request`);
    const number = created.number;
    if (typeof number !== "number")
      throw new ForgeError("refused", `${this.place} answered with no pull request`);
    let headSha = "";
    try {
      headSha = await this.branchHead(input.branch);
    } catch {
      // The branch read failing after the pull request opened is not its failure.
    }
    if (input.draft) {
      try {
        await this.client.patch(`${this.repoPath()}/pulls/${number}`, { draft: true });
      } catch {
        // A server too old for draft pull requests keeps the open one as it is.
      }
    }
    return {
      number,
      url: typeof created.html_url === "string" ? created.html_url : null,
      branch: input.branch,
      headSha,
      title: input.title,
      ...(input.draft ? { draft: true } : {}),
      body: input.body,
      ...(input.base ? { base: input.base } : {}),
    };
  }

  async branchHead(branch: string): Promise<string> {
    const read = await this.client.get<{ commit?: { sha?: unknown } } | null>(
      `${this.repoPath()}/branches/${encodeURIComponent(branch)}`,
    );
    const sha = read?.commit?.sha;
    if (typeof sha !== "string" || !isFullCommitId(sha))
      throw new ForgeError("refused", `${this.place} named no head for ${branch}`);
    return sha;
  }

  async updateChangeBody(change: ForgeChange, body: string, title?: string): Promise<void> {
    const number = numbered(change, this.place);
    await this.client.patch(`${this.repoPath()}/pulls/${number}`, {
      body,
      ...(title !== undefined ? { title } : {}),
    });
  }

  async changeFor(branch: string): Promise<ForgeChange | null> {
    const open = await this.client.get<PullRequestJson[] | null>(
      `${this.repoPath()}/pulls?state=open&limit=50`,
    );
    if (!Array.isArray(open)) throw new ForgeError("refused", `${this.place} answered unreadably`);
    const found = open.find((request) => request.head?.ref === branch);
    if (!found || typeof found.number !== "number") return null;
    return {
      number: found.number,
      url: typeof found.html_url === "string" ? found.html_url : null,
      branch,
      headSha: typeof found.head?.sha === "string" ? found.head.sha : "",
      ...(typeof found.head?.repo?.full_name === "string"
        ? { headRepo: found.head.repo.full_name }
        : {}),
      ...(typeof found.title === "string" ? { title: found.title } : {}),
      ...(found.draft === true ? { draft: true } : {}),
      ...(typeof found.base?.ref === "string" ? { base: found.base.ref } : {}),
    };
  }

  async pull(number: number): Promise<ForgePull> {
    const read = await this.client.get<PullRequestJson | null>(
      `${this.repoPath()}/pulls/${number}`,
    );
    if (!read || typeof read.number !== "number")
      throw new ForgeError("refused", `${this.place} answered unreadably`);
    return pullOf(read, { number, state: "open", merged: false, headSha: "", base: "", readiness: "computing" });
  }

  async checks(change: ForgeChange): Promise<ForgeChecks> {
    const sha = change.headSha;
    const read = await this.client.get<StatusJson[] | null>(
      `${this.repoPath()}/statuses/${sha}`,
    );
    if (!Array.isArray(read)) throw new ForgeError("refused", `${this.place} answered unreadably`);
    // Newest first: one check per context, the first row of it.
    const seen = new Set<string>();
    const items = [];
    for (const status of read) {
      const context = typeof status.context === "string" ? status.context : "";
      if (!context || seen.has(context)) continue;
      seen.add(context);
      const state =
        status.status === "success"
          ? ("success" as const)
          : status.status === "pending"
            ? ("pending" as const)
            : ("failure" as const);
      items.push({
        name: context,
        state,
        ...(typeof status.target_url === "string" && status.target_url
          ? { link: status.target_url }
          : {}),
        ...(typeof status.description === "string" && status.description
          ? { detail: status.description }
          : {}),
      });
    }
    return { items, complete: true, ...(items.length === 0 ? { notStarted: true } : {}) };
  }

  async holdsCommit(sha: string): Promise<boolean> {
    try {
      await this.client.get(`${this.repoPath()}/git/commits/${sha}`);
      return true;
    } catch (caught) {
      if (caught instanceof ForgeError && caught.failure === "not-found") return false;
      throw caught;
    }
  }

  async mergeWays(): Promise<MergeWays> {
    const repo = await this.client.get<{
      allow_merge_commits?: boolean;
      allow_squash_commits?: boolean;
      allow_rebase?: boolean;
    } | null>(this.repoPath());
    return {
      merge: repo?.allow_merge_commits !== false,
      squash: repo?.allow_squash_commits !== false,
      rebase: repo?.allow_rebase === true,
    };
  }

  async putIn(
    change: ForgeChange,
    headSha: string,
    way: MergeWay | undefined,
  ): Promise<MergeAnswer | undefined> {
    const number = numbered(change, this.place);
    if (!way)
      throw new ForgeError(
        "refused",
        `No merge strategy was read for #${number} on ${this.place}, so nothing was sent.`,
        true,
      );
    requireNamed(
      change.title ?? "",
      // i18n-exempt: names the request in an error served to the crewmate
      "pull request title",
      this.options.namingRule?.() ?? null,
    );
    try {
      await this.client.post(`${this.repoPath()}/pulls/${number}/merge`, {
        Do: MERGE_STYLE[way],
        head_commit_id: headSha,
        merge_title_field: change.squashMessage ?? change.title,
        merge_message_field: change.body ?? "",
      });
    } catch (caught) {
      // The base or head moved: the server refused to merge at that version.
      if (caught instanceof ForgeError && caught.failure === "refused") {
        const words = caught.message.toLowerCase();
        if (words.includes("outdated") || words.includes("modified") || words.includes("head"))
          throw new ForgeBaseMoved(caught.message);
      }
      throw caught;
    }
    // Forgejo answers with no commit; the pull read names what merged.
    try {
      const after = await this.pull(number);
      return after.merged && after.mergedSha ? { sha: after.mergedSha } : {};
    } catch {
      return {};
    }
  }

  async deleteBranch(branch: string): Promise<void> {
    await this.client.delete(`${this.repoPath()}/branches/${encodeURIComponent(branch)}`);
  }

  async close(change: ForgeChange): Promise<void> {
    const number = numbered(change, this.place);
    await this.client.patch(`${this.repoPath()}/pulls/${number}`, { state: "closed" });
  }

  async closeWithNote(change: ForgeChange, note: string): Promise<void> {
    const number = numbered(change, this.place);
    await this.client.post(`${this.repoPath()}/issues/${number}/comments`, { body: note });
    await this.close(change);
  }

  async ownComments(number: number, marker: string): Promise<{ id: number; body: string }[]> {
    const read = await this.client.get<
      { id?: number; body?: string; user?: { login?: string } }[] | null
    >(`${this.repoPath()}/issues/${number}/comments`);
    if (!Array.isArray(read)) return [];
    return read
      .filter(
        (comment): comment is { id: number; body: string } =>
          typeof comment.id === "number" &&
          typeof comment.body === "string" &&
          comment.body.startsWith(marker),
      )
      .map(({ id, body }) => ({ id, body }));
  }

  async writeComment(number: number, body: string, id?: number): Promise<void> {
    if (id !== undefined) {
      await this.client.patch(`${this.repoPath()}/issues/comments/${id}`, { body });
      return;
    }
    await this.client.post(`${this.repoPath()}/issues/${number}/comments`, { body });
  }

  async deleteComment(number: number, id: number): Promise<void> {
    await this.client.delete(`${this.repoPath()}/issues/comments/${id}`);
  }

  async pullComments(number: number): Promise<ForgePullComment[]> {
    const read = await this.client.get<
      { id?: number; user?: { login?: string }; created_at?: string; updated_at?: string }[] | null
    >(`${this.repoPath()}/issues/${number}/comments`);
    if (!Array.isArray(read)) return [];
    return read.flatMap((comment) =>
      typeof comment.id === "number"
        ? [
            {
              kind: "comment" as const,
              id: comment.id,
              author: typeof comment.user?.login === "string" ? comment.user.login : "unknown",
              // Forgejo's comment listing names no relation to the sign-in.
              relation: "cannot-write" as const,
            },
          ]
        : [],
    );
  }

  label(change: ForgeChange): string {
    return change.number ? `#${change.number}` : change.branch;
  }

  url(change: ForgeChange): string | null {
    if (change.url) return change.url;
    if (!change.number || !this.host || !this.location.owner || !this.location.name) return null;
    return `https://${this.host}/${this.location.owner}/${this.location.name}/pulls/${change.number}`;
  }
}
