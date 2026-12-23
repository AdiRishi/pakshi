import type { D1Database } from "@cloudflare/workers-types";
import type { SiteUser } from "@repo/auth-contract/site";
import { initializeSiteSignIn, makeSiteSignIn } from "@repo/sign-in";
import { z } from "zod";

export { codeLifetimeSeconds } from "@repo/sign-in";

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const requestCode = z.strictObject({ email, locale: z.enum(["en", "fr"]) });
const verifyCode = z.strictObject({ email, code: z.string().regex(/^[0-9]{6}$/u) });
const signOut = z.strictObject({});

export type CodeMessage = z.infer<typeof requestCode> & { code: string };

interface AuthOptions {
  db: D1Database;
  origin: string;
  secret: string;
  send: (message: CodeMessage) => Promise<void>;
}

const limits = {
  send: { recipient: 3, total: 60 },
  verify: { recipient: 10, total: 300 },
};

async function reserve(db: D1Database, action: keyof typeof limits, recipient: string) {
  const limit = limits[action];
  const [, write] = await db.batch([
    db.prepare("DELETE FROM site_auth_attempt WHERE attempted_at <= unixepoch() - 300"),
    db
      .prepare(`INSERT INTO site_auth_attempt (action, recipient, attempted_at)
        SELECT ?1, ?2, unixepoch() WHERE
          (SELECT count(*) FROM site_auth_attempt WHERE action = ?1 AND recipient = ?2) < ?3
          AND (SELECT count(*) FROM site_auth_attempt WHERE action = ?1) < ?4`)
      .bind(action, recipient, limit.recipient, limit.total),
  ]);
  return write?.meta.changes === 1;
}

async function readBody(request: Request) {
  const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json" || !request.body) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > 4096) return null;
    chunks.push(chunk);
  }
  return new Response(new Blob(chunks)).json().catch(() => null);
}

function reply(
  status: number,
  body: { user: SiteUser | null } | { ok: boolean },
  cookies?: Headers,
) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  for (const cookie of cookies?.getSetCookie() ?? []) headers.append("Set-Cookie", cookie);
  return Response.json(body, { status, headers });
}

function failure(status: number) {
  return reply(status, { ok: false });
}

export function makeAuth({ db, origin, secret, send }: AuthOptions) {
  const directory = makeSiteSignIn({ db, origin, secret });
  const canonical = new URL(origin).origin;

  async function initialize() {
    await initializeSiteSignIn(db);
    await db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS site_auth_origin (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        origin TEXT, revision INTEGER NOT NULL
      ) STRICT`),
      db.prepare("INSERT OR IGNORE INTO site_auth_origin VALUES (1, NULL, 0)"),
      db.prepare(`CREATE TABLE IF NOT EXISTS site_auth_attempt (
        action TEXT NOT NULL,
        recipient TEXT NOT NULL,
        attempted_at INTEGER NOT NULL
      ) STRICT`),
    ]);
  }

  async function handle(request: Request) {
    try {
      const url = new URL(request.url);
      if (url.origin !== canonical) {
        const custom = await db
          .prepare("SELECT origin FROM site_auth_origin WHERE singleton = 1")
          .first<string>("origin");
        if (url.origin !== custom) return failure(403);
      }
      const cookie = request.headers.get("cookie") ?? "";
      if (request.method === "GET" && url.pathname === "/__pakshi/auth/session") {
        return reply(200, { user: await directory.currentUser(cookie) });
      }
      if (request.method !== "POST") return failure(404);
      if (request.headers.get("origin") !== url.origin) return failure(403);
      switch (url.pathname) {
        case "/__pakshi/auth/request-code": {
          const input = requestCode.safeParse(await readBody(request));
          if (!input.success) return failure(400);
          const { email, locale } = input.data;
          if (!(await reserve(db, "send", email))) return failure(429);
          const code = await directory.createCode(email);
          await send({ email, locale, code });
          return reply(200, { ok: true });
        }
        case "/__pakshi/auth/verify-code": {
          const input = verifyCode.safeParse(await readBody(request));
          if (!input.success) return failure(400);
          const { email, code } = input.data;
          if (!(await reserve(db, "verify", email))) return failure(429);
          const result = await directory.verifyCode(email, code);
          if (result === "invalid") return failure(400);
          if (result === "limited") return failure(429);
          return reply(200, { user: result.user }, result.headers);
        }
        case "/__pakshi/auth/sign-out": {
          if (!signOut.safeParse(await readBody(request)).success) return failure(400);
          return reply(200, { ok: true }, await directory.signOut(cookie));
        }
        default:
          return failure(404);
      }
    } catch {
      return failure(503);
    }
  }

  return { initialize, handle, currentUser: directory.currentUser };
}
