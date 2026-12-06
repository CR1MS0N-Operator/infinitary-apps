import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SignInStep } from "./SignInStep";

// INF-8661's plan, part 5: the home's sign-in step loses nothing it showed.
// Claude's own sign-in here sends its page and a box for the code that page
// shows in one go; the page's link is the only way back to a closed tab.

const noop = () => {};

describe("this computer's sign-in that sends a page and a paste box together", () => {
  it("keeps the provider's words, Open the sign-in page and Claude's own-subscription line above the box", () => {
    const html = renderToStaticMarkup(
      <SignInStep
        flow={{
          key: "claude:p1",
          providerId: "anthropic-claude",
          notice: {
            providerId: "anthropic-claude",
            kind: "auth_url",
            message: "Open this page in your browser to sign in to Claude.",
            url: "https://claude.ai/oauth/authorize?code=true",
          },
          prompt: {
            promptId: "p1",
            providerId: "anthropic-claude",
            kind: "manual_code",
            message: "Paste the code the page shows",
          },
        }}
        providerName="Claude"
        onAnswer={noop}
        onCancel={noop}
      />,
    );
    const words = html.indexOf("Open this page in your browser to sign in to Claude.");
    const box = html.indexOf("Paste the code the page shows");
    expect(words).toBeGreaterThan(-1);
    expect(box).toBeGreaterThan(words);
    expect(html).toContain("Open the sign-in page");
    expect(html).toContain("Copy address");
    expect(html).toContain("https://claude.ai/oauth/authorize?code=true");
    expect(html).toContain("Each Claude account must be your own subscription.");
  });

  // Intent: issue #616 & idea #513 - always show the sign-in address with Copy
  // address, and on opener failure show a clear alert pointing to Device code
  // login (headless) only when the sign-in flow actually offered it.
  it("shows a no-browser alert pointing to Device code login (headless) when deviceCodeOption is set", () => {
    const url = "https://auth.openai.com/oauth/authorize?client_id=app";
    const html = renderToStaticMarkup(
      <SignInStep
        flow={{
          key: "codex:p1",
          providerId: "openai-codex",
          notice: {
            providerId: "openai-codex",
            kind: "auth_url",
            message: "A browser window should open. Complete login to finish.",
            url,
            openFailed: true,
            deviceCodeOption: true,
          },
          prompt: {
            promptId: "p1",
            providerId: "openai-codex",
            kind: "manual_code",
            message:
              "Complete login in your browser, or paste the authorization code / redirect URL here:",
          },
        }}
        providerName="Codex"
        onAnswer={noop}
        onCancel={noop}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("No browser opened.");
    expect(html).toContain("Device code login (headless)");
    expect(html).toContain(url);
    expect(html).toContain("Copy address");
  });

  it("shows the general no-browser alert for Codex saved-reset sign-in when deviceCodeOption is absent", () => {
    const url = "https://auth.openai.com/oauth/authorize?client_id=saved-reset";
    const html = renderToStaticMarkup(
      <SignInStep
        flow={{
          key: "codex:saved-reset",
          providerId: "openai-codex",
          notice: {
            providerId: "openai-codex",
            kind: "auth_url",
            message:
              "Sign in to the ChatGPT account of Personal in your browser, so Codex can use its saved reset.",
            url,
            openFailed: true,
          },
        }}
        providerName="Codex"
        onAnswer={noop}
        onCancel={noop}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("No browser opened.");
    expect(html).not.toContain("Device code login (headless)");
    expect(html).toContain(url);
    expect(html).toContain("Copy address");
  });

  it("shows the general no-browser alert on non-Codex providers when openFailed is set", () => {
    const url = "https://claude.ai/oauth/authorize?code=true";
    const html = renderToStaticMarkup(
      <SignInStep
        flow={{
          key: "claude:p2",
          providerId: "anthropic-claude",
          notice: {
            providerId: "anthropic-claude",
            kind: "auth_url",
            message: "Open this page in your browser to sign in to Claude.",
            url,
            openFailed: true,
          },
        }}
        providerName="Claude"
        onAnswer={noop}
        onCancel={noop}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("No browser opened.");
    expect(html).not.toContain("Device code login (headless)");
    expect(html).toContain(url);
    expect(html).toContain("Copy address");
  });
});
