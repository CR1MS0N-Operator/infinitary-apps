import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { sshAliasOf } from "@shared/forge";
import type { RepoHost } from "@shared/repos";
import { hostEnv } from "../hostEnv";

const run = promisify(execFile);
const read = new Map<string, string | undefined>();

/**
 * The host an SSH host alias names, as this computer's own `ssh` resolved
 * it from the person's SSH config, once `readSshHostNames` has read it;
 * undefined before that. Only the core on the computer that keeps the task
 * record installs it (`installSshHostName`), so the forge a project is stamped
 * with travels with it to a task on another computer (`docs/forge.md`, "An
 * SSH host alias").
 */
export function sshHostName(alias: string): string | undefined {
  return read.get(alias);
}

/**
 * Reads the alias of each ssh address not read yet with `ssh -G`, which
 * prints the resolved options and connects to nothing. Each alias is read
 * once per run: an SSH config edited later is read at the next start.
 */
export async function readSshHostNames(
  origins: readonly (string | null | undefined)[],
): Promise<void> {
  const aliases = new Set(origins.map(sshAliasOf).filter((alias) => alias !== undefined));
  await Promise.all(
    [...aliases]
      .filter((alias) => !read.has(alias))
      .map(async (alias) => read.set(alias, await resolved(alias))),
  );
}

/**
 * `readSshHostNames` for the projects already here. An alias ssh could not
 * read keeps the forge host its project is already stamped with, the way
 * nothing is stamped back, so the core's readings still agree with the
 * stamp and with what was saved against it.
 */
export async function readProjectSshHosts(
  projects: readonly { origin: string | null; host: RepoHost }[],
): Promise<void> {
  await readSshHostNames(projects.map((project) => project.origin));
  for (const { origin, host } of projects) {
    const alias = sshAliasOf(origin);
    if (!alias || read.get(alias) !== undefined) continue;
    if (host?.name && host.name !== alias && host.kind !== "git") read.set(alias, host.name);
  }
}

async function resolved(alias: string): Promise<string | undefined> {
  // Never hand ssh a word it could read as an option or a user@host.
  if (!/^[a-z0-9_][a-z0-9._-]*$/i.test(alias)) return undefined;
  try {
    const { stdout } = await run("ssh", ["-G", "--", alias], {
      env: hostEnv(),
      encoding: "utf8",
      // A config whose Match exec hangs must not hold a project's setup.
      timeout: 3_000,
      windowsHide: true,
    });
    return hostNameIn(stdout);
  } catch {
    return undefined;
  }
}

/** The `hostname` line of `ssh -G`'s output, lower case. */
export function hostNameIn(printed: string): string | undefined {
  const line = printed.split(/\r?\n/).find((entry) => entry.startsWith("hostname "));
  return line?.slice("hostname ".length).trim().toLowerCase() || undefined;
}
