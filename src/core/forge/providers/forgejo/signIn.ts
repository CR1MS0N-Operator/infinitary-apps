import { FORGEJO, serverHostName } from "@shared/forges";
import { ForgeError } from "../../forge";
import type { ForgeServer, ForgeWhoAmI } from "../../signIns";
import { ForgejoClient } from "./client";

/**
 * Forgejo on the person's own server (`docs/forge.md`, "Forgejo"): a token
 * the person makes under their user settings' applications, which git gives
 * the server with their login as the user name. Asking the server who the
 * token is (`GET /api/v1/user`) is both the sign-in check and its health.
 */
export function createForgejoServer(options: {
  apiBaseFor: (host: string) => string;
  fetch?: typeof fetch;
}): ForgeServer {
  return {
    ...FORGEJO,
    kind: "forgejo",
    // Codeberg, the one public Forgejo host, signs in with a token the same way.
    hosts: ["codeberg.org"],
    gitUser: "oauth2",
    signIn: (host) => ({
      host,
      name: serverHostName(host, FORGEJO),
      server: FORGEJO,
      whoAmI: async (token) => {
        const client = new ForgejoClient(host, {
          token: async () => token,
          apiBaseUrl: options.apiBaseFor(host),
          ...(options.fetch ? { fetch: options.fetch } : {}),
        });
        try {
          const user = await client.get<{ login?: unknown } | null>("/user");
          const login = typeof user?.login === "string" ? user.login : "";
          if (!login)
            // i18n-exempt: a reason for the sign-in log, never shown to a person
            return { state: "unavailable", reason: "unreadable answer", status: 200 };
          return { state: "ok", login, status: 200, gitUser: login };
        } catch (caught) {
          if (caught instanceof ForgeError) {
            if (caught.failure === "sign-in") return { state: "rejected", status: 401 };
            if (caught.failure === "permission")
              return { state: "unavailable", reason: "403", status: 403 };
            if (caught.failure === "not-found")
              return { state: "unavailable", reason: "404", status: 404 };
          }
          // i18n-exempt: a reason for the sign-in log, never shown to a person
          return { state: "unavailable", reason: "could not reach host" };
        }
      },
    }),
  };
}
