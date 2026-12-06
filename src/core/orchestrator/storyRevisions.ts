import {
  type ChangePresentation,
  type ChangePresentationRecord,
  changePresentationSchema,
} from "@shared/changePresentation";
import { parseWithZodRefusal } from "@shared/zodRefusal";

/**
 * Two revisions saying the same thing (show_merge_card): every field but the
 * revision, with each picture named by its bytes rather than the copy's
 * minted name, so staging the same files again reads as the same story.
 */
export function sameStoryWords(saved: ChangePresentation, next: ChangePresentation): boolean {
  const canonical = (story: ChangePresentation): string => {
    const names = new Map(story.assets.map((asset) => [asset.id, asset.uploadSha256]));
    // A free-form part names its pictures inside its HTML, so every name is replaced.
    const named = (value: string): string => {
      let text = value;
      for (const [id, digest] of names) text = text.replaceAll(id, digest);
      return text;
    };
    const walk = (value: unknown): unknown => {
      if (typeof value === "string") return named(value);
      if (Array.isArray(value)) return value.map(walk);
      if (value && typeof value === "object")
        return Object.fromEntries(
          Object.entries(value)
            .filter(([, item]) => item !== undefined)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, item]) => [key, walk(item)]),
        );
      return value;
    };
    const { revision: _revision, ...words } = story;
    return JSON.stringify(walk(words));
  };
  return canonical(saved) === canonical(next);
}

/**
 * A story again at a later version of its change, its words unchanged, as the
 * next revision: After media that declares no applicability gets `applicability`.
 */
export function atVersion(
  story: ChangePresentation,
  toHead: string,
  applicability: string,
): ChangePresentation {
  return parseWithZodRefusal(
    changePresentationSchema,
    {
      ...story,
      revision: story.revision + 1,
      head: toHead,
      views: story.views.map((view) => ({
        ...view,
        after: view.after.map((media) => ({
          ...media,
          applicability: media.applicability ?? applicability,
        })),
      })),
    },
    // i18n-exempt: refusal served only to the crewmate
    { prefix: "story", lead: "Story refused" },
  );
}

/**
 * The revision a named one stands for now (INF-2509): itself while it is the
 * newest, or the host's republication of it at a later version, on a pull
 * request or confirmed again on a pushed branch.
 */
export function shownRevision(
  record: ChangePresentationRecord,
  revision: number,
): number | undefined {
  const newest = record.revisions.at(-1);
  if (!newest) return undefined;
  if (newest.revision === revision) return revision;
  const refreshed = record.published ?? record.completion;
  return refreshed?.revision === newest.revision && refreshed.refreshOf === revision
    ? newest.revision
    : undefined;
}
