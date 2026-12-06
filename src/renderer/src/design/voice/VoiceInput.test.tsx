import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { VoiceInput } from "./VoiceInput";

// INF-8787: the captain expected the Continue writing mark "would only show when there's
// something already typed in the input", since an empty box already shows its placeholder.
it("shows the Continue writing mark only beside words in the message box", () => {
  const box = (value: string) =>
    renderToStaticMarkup(
      <VoiceInput value={value} keybindHint="press i to write a message" typingMark="I" />,
    );
  const empty = box("");
  expect(empty).toContain('placeholder="press i to write a message"');
  expect(empty).not.toContain("data-typing-mark");
  expect(box("Keep the project note")).toContain("data-typing-mark");
});
