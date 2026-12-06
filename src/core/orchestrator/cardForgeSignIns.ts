import { computerForgeName } from "@shared/deviceSetup";
import { hostOfServerIntegration } from "@shared/forgeKinds";
import { isForgeHostName } from "@shared/forges";
import { integrationHostArrival, integrationSignIn } from "@shared/integrations";
import type { CrewCore } from "./crewCore";

type PendingCardForgeSignIn = {
  cardId: string;
  cardTitle: string;
  actionLabel: string;
};

/**
 * Tracks first-mate cards whose open-effect sign-in button the captain clicked
 * (issue #613), keyed by forge host, and wakes the first mate once when that
 * host's sign-in reaches `ok` or renews without a waiting project setup
 * already resuming.
 */
export class CardForgeSignIns {
  private readonly pending = new Map<string, PendingCardForgeSignIn>();

  constructor(private readonly core: CrewCore) {}

  record(signIn: string, entry: PendingCardForgeSignIn): void {
    const host = forgeHostOfSignIn(signIn);
    if (host) this.pending.set(host, entry);
  }

  finish(host: string, name?: string, options?: { suppressWake?: boolean }): boolean {
    const key = host.trim().toLowerCase();
    const entry = this.pending.get(key);
    if (!entry) return false;
    this.pending.delete(key);
    if (options?.suppressWake) return false;
    this.core.hooks().notifyOp(
      {
        facts: {
          kind: "forge-sign-in",
          host: key,
          name: name ?? computerForgeName(key),
          card: { id: entry.cardId, title: entry.cardTitle },
          actionLabel: entry.actionLabel,
        },
      },
      "agent",
    );
    return true;
  }
}

export function forgeHostOfSignIn(signIn: string): string | undefined {
  const normalized = integrationSignIn(signIn).trim().toLowerCase();
  const arrival = integrationHostArrival(normalized);
  if (arrival) return arrival.host;
  const server = hostOfServerIntegration(normalized);
  if (server) return server.publicHostIsServerRow ? server.publicHost : undefined;
  if (normalized.includes(".") && isForgeHostName(normalized)) return normalized;
  return undefined;
}
