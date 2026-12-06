import type { DependencyInstall } from "./workspaceService";

/** The timeline line for a dependency install: a commission's (WI-7), or a moved task's where it runs now. */
export function installText(install: Exclude<DependencyInstall, { outcome: "skipped" }>): string {
  const seconds = `${Math.max(1, Math.round(install.ms / 1000))}s`;
  switch (install.outcome) {
    case "offline":
      return `the project's dependencies are installed (${seconds})`;
    case "online":
      return `dependencies installed; the shared pnpm store was missing packages, so they were fetched (${seconds})`;
    case "failed":
      return `could not install the project's dependencies - ${install.error}; the crewmate can do it itself`;
  }
}
