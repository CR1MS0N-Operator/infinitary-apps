import type { AuthNotice } from "@shared/providers";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { SignInStep } from "../../src/renderer/src/accounts/SignInStep";
import { fakeBridge } from "./bridge";
import { button, shown } from "./devicesTab";

// Intent: issue #616 & idea #513 - the auth_url sign-in step always shows the
// sign-in address with a keyboard-accessible Copy address button, and shows a
// clear no-browser alert when opening the page fails while keeping the address.

const CODEX_URL = "https://auth.openai.com/oauth/authorize?client_id=app&state=test";

const CODEX_NOTICE: AuthNotice = {
  providerId: "openai-codex",
  kind: "auth_url",
  message: "A browser window should open. Complete login to finish.",
  url: CODEX_URL,
  deviceCodeOption: true,
};

test("auth_url step copies the sign-in address and reports opener failure", async () => {
  const copied: string[] = [];
  const originalClipboard = navigator.clipboard;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        copied.push(text);
      },
    },
  });

  const bridge = fakeBridge({
    "inf:app:open-external": () => {
      throw new Error("xdg-open failed with exit code 3");
    },
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });

  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(
    <SignInStep
      framed
      flow={{
        key: "codex:p1",
        providerId: "openai-codex",
        notice: CODEX_NOTICE,
        prompt: {
          promptId: "p1",
          providerId: "openai-codex",
          kind: "manual_code",
          message:
            "Complete login in your browser, or paste the authorization code / redirect URL here:",
        },
      }}
      providerName="Codex"
      onAnswer={() => {}}
      onCancel={() => {}}
    />,
  );

  try {
    const aside = await shown("[data-connect-aside]");
    expect(aside.querySelector("[data-sign-in-url]")?.textContent).toBe(CODEX_URL);
    expect(aside.querySelector("[data-sign-in-open-failed]")).toBeNull();

    // Copy works by click and by keyboard.
    const copy = button(aside, "Copy address");
    await userEvent.click(copy);
    expect(copied).toEqual([CODEX_URL]);
    expect(aside.innerText).toContain("Address copied.");

    button(aside, "Open the sign-in page").focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(copy);
    await userEvent.keyboard("{Enter}");
    expect(copied).toEqual([CODEX_URL, CODEX_URL]);

    // Pressing Open the sign-in page when the opener rejects shows the alert
    // pointing to Device code login (headless) and keeps the address to copy.
    await userEvent.click(button(aside, "Open the sign-in page"));
    const alert = await shown("[data-sign-in-open-failed]");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("No browser opened.");
    expect(alert.textContent).toContain("Device code login (headless)");
    expect(aside.querySelector("[data-sign-in-url]")?.textContent).toBe(CODEX_URL);
  } finally {
    root.unmount();
    mount.remove();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: originalClipboard,
    });
  }
});
