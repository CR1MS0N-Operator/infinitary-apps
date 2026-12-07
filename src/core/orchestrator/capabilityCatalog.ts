import { readFileSync } from "node:fs";
import { join } from "node:path";
import { toolGroupCatalog } from "@shared/capabilities";
import { personalResources } from "../session/personalResources";
import { projectSkillFolders } from "../session/projectResources";
import { CAPABILITY_ALWAYS_ON } from "./capabilities";

/**
 * What the first mate may name in a task's `capabilities` (INA2-12's plan):
 * the closed tool groups with their tool names, every integration connection
 * it can reach, and the skill names and descriptions it can declare - a
 * project's own for each project, and the person's when their opt-in is on.
 *
 * The block is compact on purpose: names and one description line each, so
 * the first mate recommends from what exists rather than guessing a name the
 * host would silently drop. It grows only with what a person installed.
 */

/** One skill as the catalog names it: enough to judge, never its text. */
export type CatalogSkill = { name: string; description?: string };

/** Where a project's skills are read from, and how the catalog labels it. */
export type CatalogProject = { name: string; cwd: string };

/** The description line a skill's SKILL.md front matter carries, if any. */
export function skillDescription(dir: string): string | undefined {
  let head: string;
  try {
    head = readFileSync(join(dir, "SKILL.md"), "utf8");
  } catch {
    return undefined;
  }
  const line = /^description:\s*(.+)$/m.exec(head)?.[1]?.trim();
  if (!line) return undefined;
  // A long line is cut: the catalog says what a name is, never the skill.
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}

/** One project's skills, by name, the first folder holding a name winning. */
export function projectCatalogSkills(cwd: string): CatalogSkill[] {
  return projectSkillFolders(cwd).flatMap((skill) => {
    const description = skillDescription(skill.dir);
    return [description ? { name: skill.name, description } : { name: skill.name }];
  });
}

/** The person's own skill names, read only while their opt-in is on. */
export function personalCatalogSkills(home?: string): CatalogSkill[] {
  return personalResources(home).skills.flatMap((skill) => {
    const description = skillDescription(skill.dir);
    return [description ? { name: skill.name, description } : { name: skill.name }];
  });
}

/**
 * The catalog as the first mate's context carries it: the groups' tools, the
 * connections, and each project's skills. A project with none is left out, so
 * a bare setup pays almost nothing for it.
 */
export function capabilityCatalog(input: {
  projects: readonly CatalogProject[];
  /** The connected connections' names, as the roster lists them. */
  integrations: readonly string[];
  /** The person's own skills, read only under their opt-in. */
  personal?: readonly CatalogSkill[];
}): Record<string, unknown> {
  const projects = input.projects.flatMap((project) => {
    const skills = projectCatalogSkills(project.cwd);
    return skills.length > 0 ? [{ project: project.name, skills }] : [];
  });
  return {
    // i18n-exempt: served to the first mate's model, never shown to a person
    rule: "Declare capabilities from these names alone: what the task does not need is never loaded, and an unnamed skill or integration is hidden outright.",
    tool_groups: toolGroupCatalog().map((group) => ({
      group: group.name,
      tools: [...group.tools],
    })),
    always_on: [...CAPABILITY_ALWAYS_ON],
    ...(input.integrations.length > 0 ? { integrations: [...input.integrations] } : {}),
    ...(projects.length > 0 ? { project_skills: projects } : {}),
    ...(input.personal && input.personal.length > 0
      ? { personal_skills: [...input.personal] }
      : {}),
  };
}
