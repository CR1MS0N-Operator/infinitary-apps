import type { CardAsked } from "@shared/cards";
import { useState } from "react";
import { askedInBubble, askedLabel, askedText } from "./askedWords";
import { QuestionBubble } from "./QuestionBubble";

/** The least room the words take beside the label before they move under it. */
const WORDS_BESIDE = 240;
const WORDS_ROOM = { flex: `1 1 ${WORDS_BESIDE}px`, minWidth: 0 } as const;

/**
 * The line under a card's title saying where its work came from, with its
 * own label and time (INF-1610, INF-1963, INF-2326): the captain's words in
 * the grey bubble, or an automation's name or a task's title without it.
 */
export function AskedLine({ asked }: { asked: CardAsked }) {
  const [open, setOpen] = useState(false);
  const text = askedText(asked);
  return (
    <div
      data-card-asked={asked.kind ?? "asked"}
      // The label and the words share one row; the words move under the
      // label only when less than WORDS_BESIDE is left beside it (#627).
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "baseline",
        columnGap: "var(--space-2)",
        rowGap: "var(--space-1)",
      }}
    >
      <span
        data-card-asked-label=""
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: "var(--text-xs)",
          lineHeight: "var(--leading-body)",
          color: "var(--fg-3)",
        }}
      >
        {askedLabel(asked)}
      </span>
      {askedInBubble(asked) ? (
        // The bubble hugs its words inside the room the row leaves it.
        <span style={{ ...WORDS_ROOM, display: "flex" }}>
          <QuestionBubble text={text} open={open} onOpenChange={setOpen} />
        </span>
      ) : text.trim() ? (
        <span
          data-card-asked-name=""
          style={{
            ...WORDS_ROOM,
            fontSize: "var(--text-sm)",
            lineHeight: "var(--leading-body)",
            color: "var(--fg-2)",
          }}
        >
          {text}
        </span>
      ) : null}
    </div>
  );
}
