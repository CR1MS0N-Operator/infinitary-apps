import type { QuotaRenewal } from "../../src/core/quota/auth";
import { createQuotaFetcher, type SavedQuotaWait } from "../../src/core/quota/fetchQuota";
import type { QuotaHttp, QuotaResponse } from "../../src/core/quota/http";

/**
 * Claude accounts on one computer, as the quota sensor sees them: each with
 * its saved sign-in (a stand-in token, never a credential), its login, its
 * accepted mark and its registry row's saved wait, and a stand-in for
 * Anthropic's usage service that logs every request it receives. `open()`
 * starts the sensor the way an app start does: a fresh in-memory ledger over
 * the same rows.
 */
export type ClaudeQuotaWorld = ReturnType<typeof claudeQuotaWorld>;

type Account = {
  token: string;
  login: string;
  accepted: number;
  /** What a renewal through the account's own client does. */
  renew: () => QuotaRenewal["outcome"];
};

export type SentRequest = { at: number; account: string; token: string; status: number };

/** A usage answer as Anthropic's service shapes it, with a session window far from its reset. */
export const CLAUDE_USAGE_BODY = {
  five_hour: { utilization: 20, resets_at: "2099-01-01T00:00:00Z" },
};

export function claudeQuotaWorld(ids: string[], start: number) {
  const clock = { now: start };
  const accounts = new Map<string, Account>(
    ids.map((id) => [
      id,
      { token: `${id}-token-1`, login: `${id}-login`, accepted: 0, renew: () => "unchanged" },
    ]),
  );
  const rows = new Map<string, SavedQuotaWait>();
  const requests: SentRequest[] = [];
  const renewals: { at: number; account: string }[] = [];
  /** The stand-in service's answer to one request; 200 unless a test says otherwise. */
  let answer: (account: string, token: string, at: number) => QuotaResponse = () => ({
    status: 200,
    json: CLAUDE_USAGE_BODY,
  });
  const account = (id: string): Account => {
    const found = accounts.get(id);
    if (!found) throw new Error(`No account ${id} in this world`);
    return found;
  };
  const http: QuotaHttp = async (_url, init) => {
    const token = (init.headers?.Authorization ?? "").replace(/^Bearer /, "");
    const id = ids.find((candidate) => token.startsWith(`${candidate}-`)) ?? "unknown";
    const response = answer(id, token, clock.now);
    requests.push({ at: clock.now, account: id, token, status: response.status });
    return response;
  };
  const open = () =>
    createQuotaFetcher({
      auth: {
        accounts: () =>
          ids.map((id) => ({
            accountId: id,
            accountLabel: id,
            quotaId: "claude" as const,
            piId: "anthropic-claude",
            providerLabel: "Claude",
          })),
        resolve: async (id) => ({ apiKey: account(id).token, usingOAuth: true }),
        renew: async (id) => {
          renewals.push({ at: clock.now, account: id });
          const outcome = account(id).renew();
          return outcome === "renewed"
            ? { outcome, auth: { apiKey: account(id).token, usingOAuth: true } }
            : { outcome };
        },
      },
      http,
      models: () => [],
      now: () => clock.now,
      loginOf: (id) => account(id).login,
      acceptedMark: (id) => account(id).accepted,
      savedWait: {
        read: (id) => rows.get(id),
        write: (id, wait) => {
          if (wait) rows.set(id, wait);
          else rows.delete(id);
        },
      },
    });
  return {
    clock,
    rows,
    requests,
    renewals,
    account,
    open,
    answer: (next: typeof answer) => {
      answer = next;
    },
    /** Requests one account sent, optionally only those answered with `status`. */
    sent: (id: string, status?: number) =>
      requests.filter(
        (request) => request.account === id && (status === undefined || request.status === status),
      ),
  };
}
