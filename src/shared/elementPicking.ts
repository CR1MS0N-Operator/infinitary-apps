import { z } from "zod";
import * as m from "./i18n/messages.generated.ts";

/**
 * Point at element (docs/element-picking.md): the captain picks any element on
 * the desktop - in Infinitary's own window, a task browser's page, another
 * application or an OS surface - and the pick becomes an attachment on the
 * next message, so the crew reads structured context about the exact thing
 * instead of a prose description of where it is.
 *
 * The shapes here are shared because the overlay windows, the composer and
 * the words served to the agent all read them. The capture itself lives in
 * the main process (`src/main/elements/`); what crosses into the page is the
 * summary below, never the picture bytes.
 */

/** A rectangle in screen coordinates, in points. */
export const screenBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});
export type ScreenBox = z.infer<typeof screenBoxSchema>;

/**
 * One element of the accessibility tree an element resolved to, innermost
 * first. A chromium surface read names the DOM node and its selectors; an OS
 * tree read names the accessible object and its application. Either may carry
 * the chain of its ancestors, outermost last.
 */
export const elementNodeSchema = z.object({
  /** The element's role as the tree names it, such as button or StaticText. */
  role: z.string().max(64),
  /** Its accessible name, or the control's label, where the tree gives one. */
  name: z.string().max(240).optional(),
  /** A longer description the tree carries, where one exists. */
  description: z.string().max(480).optional(),
  /** A DOM node id or tag, on a chromium surface. */
  domId: z.string().max(240).optional(),
  /** A stable-ish CSS selector path to the node, on a chromium surface. */
  selector: z.string().max(1024).optional(),
  /** The states the tree reports, such as focused or expanded. */
  states: z.array(z.string().max(48)).max(16).optional(),
  /** The element's box on screen, in points, where the tree reports one. */
  box: screenBoxSchema.optional(),
});
export type ElementNode = z.infer<typeof elementNodeSchema>;

/**
 * How the pick resolved: which tree named the element. `region` is the
 * fallback every pick can fall back to: the place on screen with its picture,
 * when no tree names what is there.
 */
export const elementResolutionSchema = z.enum(["chromium", "os-tree", "region"]);
export type ElementResolution = z.infer<typeof elementResolutionSchema>;

/**
 * One captured element: the target context the crewmate reads. `tree` is the
 * resolved node and its ancestors when a tree named it; a region capture has
 * none. The picture is kept by the host and rides the message as a picture,
 * never in this shape.
 */
export const elementCaptureSchema = z.object({
  /** Stable id within this run of the app; the composer references it until the send. */
  id: z.string().min(1).max(64),
  resolution: elementResolutionSchema,
  /** The application the element belongs to, as the desktop names it. */
  application: z.string().max(240).optional(),
  /** The window's title, where the tree or the surface reports one. */
  windowTitle: z.string().max(240).optional(),
  /** On a browser surface, the page's address, with keys hidden as the browser reads it. */
  pageUrl: z.string().max(2048).optional(),
  /** The resolved node, innermost first, then its ancestors outermost last. */
  tree: z.array(elementNodeSchema).max(32).optional(),
  /** The box the captain pointed at on screen, in points. */
  box: screenBoxSchema,
  /** The size of the screenshot the capture drew, in pixels. */
  picture: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }),
  /** Why a pick fell back to a region, for the preview and the agent's words. */
  fallback: z.enum(["no-tree", "tree-empty"]).optional(),
  /** When the pick was made, milliseconds since the epoch, for ordering chips. */
  at: z.number().int().nonnegative(),
});
export type ElementCapture = z.infer<typeof elementCaptureSchema>;

/** The line the composer's chip shows, in the captain's language. */
export function captureWords(
  capture: Pick<ElementCapture, "tree" | "application" | "resolution">,
): string {
  const node = capture.tree?.[0];
  const what = node?.name
    ? `${node.role} "${node.name}"`
    : node
      ? node.role
      : capture.resolution === "region"
        ? m.elementPickRegion()
        : "";
  return [what, capture.application].filter(Boolean).join(" · ");
}

/**
 * The structured block the agent reads, after the captain's words. English:
 * it is served to a model. The picture rides the message beside it; the block
 * says which attachment number shows this element, or that the picture was
 * refused or never taken, so the agent goes by the box alone.
 */
export function elementCaptureBlock(capture: ElementCapture, pictureNumber: number | null): string {
  const tree =
    capture.tree && capture.tree.length > 0
      ? (capture.tree as [ElementNode, ...ElementNode[]])
      : null;
  const node = tree?.[0];
  const rest = tree?.slice(1) ?? [];
  // i18n-exempt: the whole block is served to a model, never shown (docs/i18n.md, "What stays English")
  const pictureLine =
    pictureNumber === null
      ? "(the picture is missing: it was refused or never taken, so go by the screen box alone)"
      : `(attachment ${pictureNumber} is the element's region of the frozen frame around it)`;
  // i18n-exempt: the whole block is served to a model, never shown (docs/i18n.md, "What stays English")
  return [
    `Pointed at element${pictureNumber === null ? "" : ` ${pictureNumber}`} ${pictureLine}:`,
    ...(capture.application ? [`- application: ${capture.application}`] : []),
    ...(capture.windowTitle ? [`- window: "${capture.windowTitle}"`] : []),
    ...(capture.pageUrl ? [`- page: ${capture.pageUrl}`] : []),
    `- screen box: ${Math.round(capture.box.x)},${Math.round(capture.box.y)} ${Math.round(capture.box.width)}×${Math.round(capture.box.height)} in screen points`,
    ...(node
      ? [
          `- element: ${node.role}${node.name ? ` "${node.name}"` : ""}${node.description ? ` — ${node.description}` : ""}`,
          ...(node.selector ? [`- css selector: ${node.selector}`] : []),
          ...(node.domId ? [`- dom id: ${node.domId}`] : []),
          ...(node.states && node.states.length > 0 ? [`- states: ${node.states.join(", ")}`] : []),
          ...(rest.length > 0
            ? [
                `- ancestry: ${rest
                  .map((a) => `${a.role}${a.name ? ` "${a.name}"` : ""}`)
                  .reverse()
                  .join(" > ")}`,
              ]
            : []),
          `- resolved through: ${capture.resolution === "chromium" ? "the surface's own accessibility tree" : "the operating system's accessibility tree"}`,
        ]
      : [
          `- element: unnamed region — ${capture.fallback === "no-tree" ? "no accessibility tree is available on this system" : "the accessibility tree names nothing here"}; go by the screenshot and the box`,
        ]),
  ].join("\n");
}
