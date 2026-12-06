import { randomUUID } from "node:crypto";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { AuthNotice } from "@shared/providers";
import type { AuthInteractionBridge } from "./piAuth";

export type AuthInteractionOptions = {
  /**
   * Answers a prompt the app already knows the answer to, so it never
   * reaches the person: undefined lets it through.
   */
  answer?: (prompt: { type: string }) => string | undefined;
};

/**
 * Maps Pi's login interaction onto the app's AuthInteractionBridge, tagging
 * every prompt and notice with the account it belongs to so the renderer
 * can route them to the right row.
 *
 * Codex's first step is a select (browser vs device code). That prompt has
 * to reach the UI; if it does not, login waits forever and the button hangs.
 */
export function buildAuthInteraction(
  providerId: string,
  accountId: string,
  bridge: AuthInteractionBridge,
  options: AuthInteractionOptions = {},
): Parameters<ModelRuntime["login"]>[2] {
  let offeredDeviceCode = false;
  return {
    prompt: async (prompt) => {
      if (
        prompt.type === "select" &&
        prompt.options.some((option) => option.id === "device_code")
      ) {
        offeredDeviceCode = true;
      }
      const known = options.answer?.(prompt);
      if (known !== undefined) return known;
      const reply = bridge.prompt({
        promptId: randomUUID(),
        providerId,
        accountId,
        kind: prompt.type,
        message: prompt.message,
        ...("placeholder" in prompt && prompt.placeholder
          ? { placeholder: prompt.placeholder }
          : {}),
        // Bedrock's sign-in adds a starting value Pi's own prompt type does not name.
        ...("value" in prompt && typeof prompt.value === "string" && prompt.value
          ? { value: prompt.value }
          : {}),
        ...(prompt.type === "select" ? { options: [...prompt.options] } : {}),
      });
      if (!prompt.signal) return reply;
      if (prompt.signal.aborted) throw new Error("Sign in cancelled");
      return new Promise<string>((resolve, reject) => {
        const onAbort = () => reject(new Error("Sign in cancelled"));
        prompt.signal?.addEventListener("abort", onAbort, { once: true });
        void reply.then(resolve, reject).finally(() => {
          prompt.signal?.removeEventListener("abort", onAbort);
        });
      });
    },
    notify: (event) => {
      if (event.type === "auth_url") {
        const notice: AuthNotice = {
          providerId,
          accountId,
          kind: "auth_url",
          message: event.instructions ?? "Finish signing in with your browser.",
          url: event.url,
          ...(offeredDeviceCode ? { deviceCodeOption: true } : {}),
        };
        const opening = bridge.openExternal(event.url);
        bridge.notify(notice);
        // Keep the login alive when the browser fails to open so the person can
        // copy the address and finish (or cancel and switch to device code).
        void opening.catch(() => {
          bridge.notify({ ...notice, openFailed: true });
        });
        return;
      }
      if (event.type === "device_code") {
        bridge.notify({
          providerId,
          accountId,
          kind: "device_code",
          message: `Enter code at ${event.verificationUri}`,
          url: event.verificationUri,
          userCode: event.userCode,
          ...(typeof event.expiresInSeconds === "number"
            ? { expiresAt: Date.now() + event.expiresInSeconds * 1000 }
            : {}),
        });
        return;
      }
      bridge.notify({
        providerId,
        accountId,
        kind: event.type,
        message: event.message,
      } as AuthNotice);
    },
  };
}
