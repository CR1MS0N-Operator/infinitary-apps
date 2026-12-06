import * as m from "@shared/i18n/messages.generated";
import { useState } from "react";
import { Button } from "../design";

/**
 * Open over http on the line under the task browser's row
 * (docs/task-browser.md, "Open over http"; the design skill's TaskBrowser
 * page): offered only while the captain holds the page, for what they typed
 * whose https did not answer or the plain-http address the page rests on.
 * The press sends that address once; the page's computer allows its site
 * over http until Return control or a stop, and nothing keeps the press.
 */
export function TaskBrowserHttpOffer({
  taskId,
  url,
  off,
  onRefusal,
}: {
  taskId: string;
  /** What the captain typed, or the page's own plain-http address. */
  url: string;
  /** Why changes are off on this window, as every other control here says. */
  off?: string | undefined;
  /** Why the page's computer did not open it, for the same line. */
  onRefusal: (text: string) => void;
}) {
  const [sending, setSending] = useState(false);
  const open = async () => {
    setSending(true);
    try {
      const answer = await window.infinitary.browser.input(taskId, { kind: "http", url });
      if (!answer.ok) onRefusal(answer.text);
    } catch (caught) {
      onRefusal((caught instanceof Error && caught.message) || m.cardBrowserAddressFailed());
    } finally {
      setSending(false);
    }
  };
  return (
    <Button
      variant="ghost"
      size="sm"
      pending={sending}
      off={off !== undefined}
      note={off}
      onClick={() => void open()}
    >
      {m.cardBrowserOpenOverHttp()}
    </Button>
  );
}
