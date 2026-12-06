import { createHash } from "node:crypto";
import type { Deps, Mode, Outcome } from "./release-announce.ts";
import { exchangeXGrant, RECONNECT, X_API, type XClient } from "./x-announcement-auth.ts";
import type { XDraft } from "./x-announcement-draft.ts";

export type XCredentials = XClient & { refresh: string; writer: string };
export type XChannel = {
  draft: () => Promise<XDraft>;
  preview: (draft: XDraft) => void;
  credentials: () => XCredentials | null;
  saveGrant: (writer: string, refresh: string) => boolean;
};

type Journal = {
  exists: (ref: string) => Promise<boolean>;
  commit: () => Promise<string>;
  call: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: unknown }>;
};

async function sendX(token: string, draft: XDraft, deps: Deps) {
  const request = (path: string, body: unknown) => deps.fetch(`${X_API}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  const dataId = async (response: Response) => {
    const body = (await response.json().catch(() => null)) as { data?: { id?: unknown } } | null;
    const id = body?.data?.id;
    return typeof id === "string" && /^\d+$/.test(id) ? id : null;
  };
  const ids: string[] = [];
  try {
    for (const picture of draft.pictures) {
      const uploaded = await request("/2/media/upload", { media: picture.bytes.toString("base64"), media_category: "tweet_image" });
      const id = uploaded.ok ? await dataId(uploaded) : null;
      if (!id) return { kind: "refused", why: `uploading ${picture.name} answered ${uploaded.status} without a usable id` } as const;
      const metadata = await request("/2/media/metadata", { id, metadata: { alt_text: { text: picture.alt } } });
      const confirmation = (await metadata.json().catch(() => null)) as { data?: { id?: unknown }; errors?: unknown } | null;
      const errors = confirmation?.errors;
      if (!metadata.ok || confirmation?.data?.id !== id || (errors !== undefined && (!Array.isArray(errors) || errors.length > 0)))
        return { kind: "refused", why: `X did not confirm alt text for ${picture.name} (HTTP ${metadata.status})` } as const;
      ids.push(id);
    }
  } catch {
    return { kind: "refused", why: "the media service did not confirm every upload and its alt text" } as const;
  }

  try {
    const body = { text: draft.text, media: { media_ids: ids } };
    let response = await request("/2/tweets", body);
    if (response.status === 429) {
      const retry = response.headers.get("retry-after");
      const reset = response.headers.get("x-rate-limit-reset");
      const delay = retry !== null
        ? (/^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - deps.now())
        : reset !== null ? Number(reset) * 1000 - deps.now() : 1000;
      // Beyond this wait the runner could be cancelled before it records the result of a retry.
      if (Number.isFinite(delay) && delay <= 15 * 60_000) {
        await deps.sleep(Math.max(0, delay));
        response = await request("/2/tweets", body);
      }
    }
    if (response.status >= 400 && response.status < 500)
      return { kind: "refused", why: `creating the post answered ${response.status}` } as const;
    const id = response.ok ? await dataId(response) : null;
    if (id) return { kind: "posted", id } as const;
    return { kind: "ambiguous", why: `creating the post answered ${response.status} without confirming a post id` } as const;
  } catch {
    return { kind: "ambiguous", why: "creating the post did not return an answer" } as const;
  }
}

export async function announceOnX(
  mode: Mode, version: string, channel: XChannel, deps: Deps, journal: Journal,
  listed: () => Promise<boolean>, waitForListing: () => Promise<boolean>,
): Promise<Outcome> {
  const claim = `refs/announcements/x/v${version}`;
  const posted = `refs/announcements/x-posted/v${version}`;
  const replay = `Check @getinfinitary first; only if the post is absent, run gh workflow run release-announce.yml --ref main -f channel=x -f mode=replay -f version=${version}.`;
  const already = (): Outcome => ({ exit: 0, result: "already_announced", version, message: `${version} was already announced on X.` });
  const ambiguous = (why: string): Outcome => ({ exit: 1, result: "ambiguous", version, message: `${why}. The claim stays; nothing retries automatically. ${replay}` });

  if (mode !== "preview") {
    if (await journal.exists(posted)) return already();
    const claimed = await journal.exists(claim);
    if (mode === "normal" && claimed) return ambiguous(`${version} has an X claim but no posted marker`);
    if (mode === "replay" && !claimed)
      return { exit: 1, result: "invalid", version, message: "An X replay needs an existing claim. Nothing posted." };
  }

  let draft: XDraft;
  try {
    draft = await channel.draft();
  } catch (error) {
    return { exit: 1, result: "invalid", version, message: `Could not build the X draft: ${error instanceof Error ? error.message : "unknown error"}` };
  }
  if (mode === "preview") {
    channel.preview(draft);
    return { exit: 0, result: "preview", version, message: `Preview only; nothing posted. What's new ${await listed() ? "lists" : "does not list"} ${version}.` };
  }

  const credentials = channel.credentials();
  if (!credentials)
    return { exit: 1, result: "signed_out", version, message: `X credentials are missing. Connect with ${RECONNECT}. Nothing posted.` };
  if (!(await waitForListing()))
    return { exit: 1, result: "whats_new_not_listed", version, message: `What's new did not list ${version} within 30 minutes. Nothing posted.` };
  const commit = await journal.commit();
  const grant = await exchangeXGrant(deps.fetch, credentials, { grant_type: "refresh_token", refresh_token: credentials.refresh });
  if (!grant)
    return { exit: 1, result: "signed_out", version, message: `X did not return a renewed grant. Reconnect with ${RECONNECT}. Nothing posted.` };
  if (!channel.saveGrant(credentials.writer, grant.refresh_token))
    return { exit: 1, result: "grant_not_saved", version, message: `The renewed X grant could not be saved. Reconnect with ${RECONNECT}. Nothing posted.` };

  if (mode === "normal") {
    const created = await journal.call("POST", "/git/refs", { ref: claim, sha: commit });
    if (created.status === 422 && (await journal.exists(claim)))
      return (await journal.exists(posted)) ? already() : ambiguous(`${version} has an X claim but no posted marker`);
    if (created.status !== 201)
      return { exit: 1, result: "github_error", version, message: `Creating ${claim} answered ${created.status}. Nothing posted.` };
  }

  const answer = await sendX(grant.access_token, draft, deps);
  if (answer.kind === "ambiguous") return ambiguous(`X: ${answer.why}`);
  if (answer.kind === "refused") {
    // A failed replay does not resolve whether the first attempt published.
    if (mode === "replay")
      return { exit: 1, result: "refused", version, message: `X: ${answer.why}. The original claim stays. ${replay}` };
    const released = await journal.call("DELETE", `/git/refs/${claim.slice(5)}`).catch(() => null);
    const cleared = released?.status === 204;
    return { exit: 1, result: "refused", version, message: `X: ${answer.why}. No post was created by this run. ${cleared ? "The claim was released." : `The claim release was not confirmed. ${replay}`}` };
  }

  const digest = createHash("sha256").update(JSON.stringify({ text: draft.text, pictures: draft.pictures.map(({ alt, bytes }) => ({ alt, sha256: createHash("sha256").update(bytes).digest("hex") })) })).digest("hex");
  const message = `X post ${answer.id}\nPayload sha256 ${digest}\n`;
  deps.log(message.trimEnd());
  try {
    const tag = await journal.call("POST", "/git/tags", { tag: `announced-x-v${version}`, message, object: commit, type: "commit" });
    const sha = (tag.json as { sha?: string } | null)?.sha;
    if (tag.status === 201 && sha) {
      const marker = await journal.call("POST", "/git/refs", { ref: posted, sha });
      if (marker.status === 201) return { exit: 0, result: "posted", version, messageId: answer.id, message: `Posted ${version} on X as ${answer.id}.` };
    }
  } catch {
    // A lost GitHub response after posting must not be reported as an unposted release.
  }
  return { exit: 1, result: "posted", version, messageId: answer.id, message: `X created post ${answer.id}, but ${posted} was not confirmed. Keep the claim and check the marker before repairing it (docs/alpha.md).` };
}
