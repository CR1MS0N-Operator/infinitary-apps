import {
  FORMAL_VERIFICATION_LABEL,
  type FormalVerification,
  formalVerificationNoRuleLine,
  formalVerificationStrength,
  formalVerificationSummary,
} from "@shared/formalVerification";
import { presentationHtmlText as html, presentationMarkdownText as md } from "./presentationText";

/**
 * A story's formal verification part as the pull request draws it, first
 * under Checked (docs/forge.md, "A formal verification part"). A nested list
 * reads the same on every host, Bitbucket's HTML-free Markdown included. Its
 * items take "*" because the Checked facts after it take "-": a different
 * marker starts a new list, so the facts keep their own task boxes.
 */
export function formalVerificationMarkdown(part: FormalVerification | undefined): string {
  if (!part?.rules) return "";
  return [
    `**${FORMAL_VERIFICATION_LABEL}** · ${formalVerificationSummary(part.rules.length)}`,
    part.rules
      .map((rule) =>
        [
          `* ${md(rule.rule)}`,
          `  - ${md(formalVerificationStrength(rule))}`,
          // i18n-exempt: a saved story keeps the host's English outline, read where the project lives (docs/i18n.md)
          `  - Break check: ${md(rule.breakCheck)}`,
          // i18n-exempt: a saved story keeps the host's English outline, read where the project lives (docs/i18n.md)
          `  - Not checked: ${md(rule.unchecked)}`,
        ].join("\n"),
      )
      .join("\n"),
  ].join("\n\n");
}

/** The merge card's labeled block, first under Checked, above Live validation. */
export function formalVerificationCard(part: FormalVerification | undefined): string {
  if (!part?.rules) return "";
  // A grid keeps a long value's wrapped lines beside its key, not under it.
  const row = (key: string, value: string) =>
    `<div style="display:grid;grid-template-columns:88px minmax(0,1fr);column-gap:var(--space-2);margin:var(--space-1) 0"><span style="font-family:var(--font-mono);font-size:var(--text-xs);color:var(--fg-3);padding-top:2px">${key}</span><span>${html(value)}</span></div>`;
  const tag = (words: string) =>
    `<span style="display:inline-block;padding:1px var(--space-1);font-family:var(--font-mono);font-size:var(--text-xs);color:var(--fg-1);background:var(--bg-2);border:1px solid var(--line-2);border-radius:var(--radius-s)">${html(words)}</span>`;
  // i18n-exempt: a saved story keeps the host's English outline, read where the project lives (docs/i18n.md)
  const rules = part.rules
    .map(
      (rule) =>
        `<div data-formal-rule><p style="margin:var(--space-2) 0 var(--space-1);color:var(--fg-1)">${html(rule.rule)}</p><p style="margin:var(--space-1) 0">${tag(formalVerificationStrength(rule))}</p>${row("Break check", rule.breakCheck)}${row("Not checked", rule.unchecked)}</div>`,
    )
    .join("");
  return `<section data-formal-verification style="border:1px solid var(--accent);background:var(--accent-dim);border-radius:var(--radius-m);padding:var(--space-2) var(--space-3);margin:0 0 var(--space-3)"><p style="margin:0;display:flex;flex-wrap:wrap;gap:2px 10px;align-items:baseline"><strong style="font-size:14px;color:var(--fg-1)">${FORMAL_VERIFICATION_LABEL}</strong> <span style="color:var(--fg-2)">${formalVerificationSummary(part.rules.length)}</span></p>${rules}</section>`;
}

/** The no-rule reason's one line, first under How it was checked; none when the story names rules or nothing. */
export function formalVerificationCheckedLines(part: FormalVerification | undefined): string[] {
  return part?.noRule ? [formalVerificationNoRuleLine(part.noRule)] : [];
}
