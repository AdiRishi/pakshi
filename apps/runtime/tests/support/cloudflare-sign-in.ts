import { createHash } from "node:crypto";

import { expect, vi } from "vitest";

export const siteAccount = { id: "a".repeat(32), name: "Mill Street" };
const superAdministrator = "Super Administrator - All Privileges";

export interface Member {
  readonly id: string;
  readonly account: { readonly id: string; readonly name: string };
  readonly status: string;
  readonly roles: readonly string[];
}
export const ada: Member = {
  id: "ada-membership",
  account: siteAccount,
  status: "accepted",
  roles: [superAdministrator],
};

export interface Approval {
  readonly scope?: string;
  /** Loses the connection for one of the requests, as if the Worker or Cloudflare stopped there. */
  readonly loses?: "memberships" | "revocation";
  /** What happens at the site while Cloudflare reads the memberships. */
  readonly during?: () => Promise<void>;
}

/** Cloudflare's OAuth and membership endpoints, as their documentation and the live trial describe them. */
export function simulateCloudflare() {
  const codes = new Map<string, { query: URLSearchParams; person: readonly Member[] } & Approval>();
  const live = new Map<string, { person: readonly Member[] } & Approval>();

  async function answer(request: Request) {
    const url = new URL(request.url);
    const form = request.method === "POST" ? new URLSearchParams(await request.text()) : null;
    if (url.href === "https://dash.cloudflare.com/oauth2/token" && form) {
      const code = form.get("code") ?? "";
      const grant = codes.get(code);
      codes.delete(code);
      const challenge = createHash("sha256")
        .update(form.get("code_verifier") ?? "")
        .digest("base64url");
      if (
        !grant ||
        form.get("grant_type") !== "authorization_code" ||
        form.get("client_id") !== grant.query.get("client_id") ||
        form.get("redirect_uri") !== grant.query.get("redirect_uri") ||
        challenge !== grant.query.get("code_challenge")
      )
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      const tokens = { access_token: `access-${code}`, refresh_token: `refresh-${code}` };
      for (const token of Object.values(tokens)) live.set(token, grant);
      return Response.json({
        ...tokens,
        token_type: "bearer",
        expires_in: 3600,
        scope: grant.scope ?? "memberships.read",
      });
    }
    if (url.href === "https://dash.cloudflare.com/oauth2/revoke" && form) {
      const token = form.get("token") ?? "";
      if (live.get(token)?.loses === "revocation") throw new TypeError("Connection lost");
      live.delete(token);
      return new Response();
    }
    if (url.origin + url.pathname === "https://api.cloudflare.com/client/v4/memberships") {
      const token = request.headers.get("authorization")?.replace("Bearer ", "");
      const grant = live.get(token ?? "");
      if (!grant)
        return Response.json(
          { success: false, errors: [{ code: 10000, message: "Authentication error" }] },
          { status: 403 },
        );
      if (grant.loses === "memberships") throw new TypeError("Connection lost");
      await grant.during?.();
      const result = grant.person.filter(
        ({ account }) => account.name === url.searchParams.get("account.name"),
      );
      return Response.json({
        success: true,
        errors: [],
        messages: [],
        result,
        result_info: { page: 1, per_page: 50, count: result.length, total_count: result.length },
      });
    }
    throw new Error(`Cloudflare has no ${request.method} ${url.href}`);
  }
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
    answer(new Request(input, init)),
  );

  return {
    /** Somebody approves in their browser. Cloudflare sends this back to the command. */
    approve: (authorize: string, person: readonly Member[] = [ada], options: Approval = {}) => {
      const { origin, pathname, searchParams: query } = new URL(authorize);
      expect(origin + pathname).toBe("https://dash.cloudflare.com/oauth2/auth");
      expect(Object.fromEntries(query)).toMatchObject({
        response_type: "code",
        scope: "memberships.read",
        code_challenge_method: "S256",
        prompt: "consent",
      });
      const code = crypto.randomUUID();
      codes.set(code, { query, person, ...options });
      return { state: query.get("state") ?? "", code };
    },
    /** What could still read the administrator's memberships. */
    liveTokens: () => live.size,
  };
}
