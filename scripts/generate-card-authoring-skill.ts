import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type * as CardContract from "../src/core/prompts/cardContract.ts";
import { staleGeneratedFile } from "./github-errors.ts";
import { openModuleRunner, REPO_ROOT } from "./moduleRunner.ts";

/**
 * Writes the card-authoring runbook skill from `CREWMATE_CARD_AUTHORING`, the
 * one source of the card contract (INA2-48's approved plan, piece 3). A
 * change task's system prompt carries only a compact summary and points here
 * by this skill's name, so the skill must hold the full contract word for
 * word; generating it keeps the two from drifting apart. With `--check`,
 * which `pnpm check` runs, it writes nothing and fails when the file differs.
 */
const SKILL = join("resources", "runbooks", "care", "skills", "card-authoring", "SKILL.md");
const runner = await openModuleRunner();
try {
  const { CREWMATE_CARD_AUTHORING } = await runner.import<typeof CardContract>(
    join(REPO_ROOT, "src", "core", "prompts", "cardContract.ts"),
  );
  const path = join(REPO_ROOT, SKILL);
  const rendered = `---
name: card-authoring
description: The full card authoring contract - how a card's body, questions, controls, figures, demos and previews are written - for when a card needs more than a plain merge card or outcome note. Generated from CREWMATE_CARD_AUTHORING.
---

# Card authoring

${CREWMATE_CARD_AUTHORING}
`;
  if (process.argv.includes("--check")) {
    if (readFileSync(path, "utf8") !== rendered)
      throw staleGeneratedFile(SKILL, "node scripts/generate-card-authoring-skill.ts");
  } else {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, rendered);
    console.log(`wrote ${SKILL}`);
  }
} finally {
  await runner.close();
}
