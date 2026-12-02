import { ForgeError } from "../../forge";

/**
 * A Forgejo (or Gitea) server's REST API (`docs/forge.md`, "Forgejo"):
 * `/api/v1` under the host, with the token the person made on the server
 * sent as `Authorization: token`, as the server's own clients send it.
 * One client per host; the person signs in to each of their servers.
 */

export type ForgejoOptions = {
  token: () => Promise<string | undefined>;
  apiBaseUrl: string;
  fetch?: typeof fetch;
  /** Called once when the server answers the token with a 401. */
  onSignInRejected?: () => void;
};

/** The API address of a Forgejo host; `INFINITARY_FORGEJO_API_URL` stands in in dev and e2e only. */
export function forgejoApiBaseFor(
  host: string,
  options: { packaged: boolean; env?: NodeJS.ProcessEnv },
): string {
  const override = (options.env ?? process.env).INFINITARY_FORGEJO_API_URL?.trim();
  if (!options.packaged && override) return override.replace(/\/+$/, "");
  return `https://${host}/api/v1`;
}

const REQUEST_TIMEOUT_MS = 30_000;

export class ForgejoClient {
  constructor(
    readonly host: string,
    private readonly options: ForgejoOptions,
  ) {}

  get place(): string {
    return /* i18n-exempt: an error the crew reads, never a person */ `Forgejo at ${this.host}`;
  }

  private async call(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; json: unknown }> {
    const token = await this.options.token();
    if (!token) throw new ForgeError("sign-in", `not signed in to ${this.place}`, true);
    const fetcher = this.options.fetch ?? fetch;
    let response: Response;
    try {
      response = await fetcher(`${this.options.apiBaseUrl}${path}`, {
        method,
        headers: {
          authorization: /* i18n-exempt: the header Forgejo expects, never a person's words */ `token ${token}`,
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (caught) {
      throw new ForgeError(
        "transient",
        `could not reach ${this.place}: ${caught instanceof Error ? caught.message : String(caught)}`,
        true,
      );
    }
    if (response.status === 401) {
      this.options.onSignInRejected?.();
      throw new ForgeError("sign-in", `${this.place} refused the sign-in`);
    }
    if (response.status === 403)
      throw new ForgeError("permission", `${this.place} refused what was asked`);
    if (response.status === 404)
      throw new ForgeError("not-found", `${this.place} found nothing there`);
    const text = await response.text().catch(() => "");
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // An unreadable answer is a refusal below.
    }
    if (!response.ok) {
      const words =
        json &&
        typeof json === "object" &&
        typeof (json as { message?: unknown }).message === "string"
          ? (json as { message: string }).message
          : text.slice(0, 200);
      throw new ForgeError("refused", `${this.place} refused (${response.status}): ${words}`);
    }
    return { status: response.status, json };
  }

  async get<T>(path: string): Promise<T> {
    return (await this.call("GET", path)).json as T;
  }

  async post<T>(path: string, body: unknown): Promise<T> {
    return (await this.call("POST", path, body)).json as T;
  }

  async patch<T>(path: string, body: unknown): Promise<T> {
    return (await this.call("PATCH", path, body)).json as T;
  }

  async delete(path: string): Promise<void> {
    try {
      await this.call("DELETE", path);
    } catch (caught) {
      if (caught instanceof ForgeError && caught.failure === "not-found") return;
      throw caught;
    }
  }
}
