import * as m from "@shared/i18n/messages.generated";
import { useEffect, useRef, useState } from "react";
import { Button, IconButton } from "../design";

/** How long Copy reads Copied after its press. */
const COPIED_MS = 1_500;

/**
 * Notice shown in a card's attachment strip when the captain presses a link
 * whose address a card or the app refuses to open (docs/ui-plugins.md,
 * "A frame's links"): names the address in mono with Copy and Dismiss so the
 * refusal never fails silently to the console.
 */
export function CardRefusedLink({ href, onDismiss }: { href: string; onDismiss: () => void }) {
  const [copiedHref, setCopiedHref] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const copied = copiedHref === href;

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  const copy = () => {
    void navigator.clipboard
      .writeText(href)
      .then(() => {
        setCopiedHref(href);
        if (timerRef.current !== null) clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setCopiedHref(null);
        }, COPIED_MS);
      })
      .catch(() => {});
  };

  return (
    <div
      role="status"
      data-card-refused-link=""
      data-refused-href={href}
      style={{
        display: "flex",
        alignItems: "center",
        gap: "var(--space-3)",
        minWidth: 0,
        fontSize: "var(--text-xs)",
      }}
    >
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ color: "var(--fg-2)" }}>{m.cardLinkRefused()}</span>
        <span
          data-refused-link-address=""
          title={href}
          style={{
            fontFamily: "var(--font-mono)",
            color: "var(--fg-1)",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            userSelect: "text",
          }}
        >
          {href}
        </span>
      </div>
      <Button
        variant="secondary"
        size="sm"
        data-refused-link-copy=""
        onClick={copy}
        style={{ flex: "none" }}
      >
        {copied ? m.cardNoteCopied() : m.cardNoteCopy()}
      </Button>
      <IconButton
        label={m.cardLinkRefusedDismiss()}
        data-refused-link-dismiss=""
        size={28}
        onClick={onDismiss}
        style={{ flex: "none", color: "var(--fg-3)" }}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </IconButton>
    </div>
  );
}
