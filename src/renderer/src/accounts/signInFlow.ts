import type { AccountView } from "@shared/accounts";
import type { ForgesView } from "@shared/forges";
import type { AuthNotice, AuthPromptView } from "@shared/providers";
import type { DeviceSignInFlow } from "@shared/signIns";

/**
 * One sign-in as Settings draws it, wherever it runs (INF-8661's plan, part
 * 5): this computer's own, from the auth notices and prompts it sends and the
 * add or sign-in it awaits, or a computer's that runs work, from the flow the
 * home keeps for it (`DeviceSignInFlow`). The one sign-in step
 * (`SignInStep.tsx`) draws it, under the row or foot that started it.
 */
export type SignInView = {
  /** Stable for one sign-in and its current prompt, so a typed draft never outlives either. */
  key: string;
  /** The provider, or for a sign-in where projects live, its host ("github.com"). */
  providerId: string;
  /** The account signing in again; absent for a new one. */
  accountId?: string;
  notice?: AuthNotice;
  prompt?: AuthPromptView;
  /** The address the sign-in opens, where the browser part runs. */
  link?: string;
  ended?: SignInEnded;
};

export type SignInEnded = {
  outcome: "failed" | "signs-in-there";
  /** The provider's or the computer's words; absent, the step says it did not finish. */
  error?: string;
  /** Its code ran out, past the moment the provider's own answer gave. */
  expired?: boolean;
};

/**
 * Whether a sign-in that ended without signing in ended because its code ran
 * out: past the moment its last device code's own answer gave (`expiresAt`).
 */
export function codeRanOut(notice: AuthNotice | null | undefined, now: number): boolean {
  const expiresAt = notice?.kind === "device_code" ? notice.expiresAt : undefined;
  return expiresAt !== undefined && now >= expiresAt;
}

/**
 * A computer's flow as the step draws it. A flow the person cancelled draws
 * nothing, as at home; one that signed in leaves its row to say so.
 */
export function computerFlow(flow: DeviceSignInFlow, now: number): SignInView | null {
  const base = {
    key: `${flow.signInId}:${flow.prompt?.promptId ?? ""}`,
    providerId: flow.providerId,
    ...(flow.accountId ? { accountId: flow.accountId } : {}),
    ...(flow.notice ? { notice: flow.notice } : {}),
    ...(flow.link ? { link: flow.link } : {}),
  };
  if (!flow.ended) return { ...base, ...(flow.prompt ? { prompt: flow.prompt } : {}) };
  const { outcome, error } = flow.ended;
  if (outcome === "cancelled" || outcome === "signed-in") return null;
  if (outcome === "signs-in-there") return { ...base, ended: { outcome } };
  return {
    ...base,
    ended: {
      outcome: "failed",
      ...(error ? { error } : {}),
      ...(codeRanOut(flow.notice, now) ? { expired: true } : {}),
    },
  };
}

/**
 * This computer's own sign-in where projects live, from what its forge
 * sign-ins say: the code to read while it runs, or how it ended.
 */
export function forgeFlow(
  view: Pick<ForgesView, "flow" | "ended">,
  unreachable: (host: string) => string,
): SignInView | null {
  const { flow, ended } = view;
  if (flow)
    return {
      key: `${flow.host}:${flow.userCode}:${flow.expiresAt}`,
      providerId: flow.host,
      notice: {
        providerId: flow.host,
        kind: "device_code",
        message: "",
        userCode: flow.userCode,
        url: flow.verificationUri,
        expiresAt: flow.expiresAt,
      },
      link: flow.verificationUri,
    };
  if (!ended) return null;
  return {
    key: `${ended.host}:ended`,
    providerId: ended.host,
    ended:
      ended.end === "expired"
        ? { outcome: "failed", expired: true }
        : { outcome: "failed", error: unreachable(ended.host) },
  };
}

/**
 * One computer's accounts in the list's order, wherever they live: its
 * providers' catalog order, then age (INF-8661's plan, disagreement 45).
 * A provider the computer does not list goes last.
 */
export function orderedAccounts<T extends Pick<AccountView, "providerId" | "createdAt">>(
  accounts: readonly T[],
  providers: readonly { id: string }[],
): T[] {
  const order = new Map(providers.map((provider, index) => [provider.id, index]));
  const place = (account: T) => order.get(account.providerId) ?? Number.MAX_SAFE_INTEGER;
  return [...accounts].sort((a, b) => place(a) - place(b) || a.createdAt - b.createdAt);
}
