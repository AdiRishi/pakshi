import type { D1Database } from "@cloudflare/workers-types";
import type { SiteUser } from "@repo/auth-contract/site";
import { initializeSiteSignIn, makeSiteSignIn } from "@repo/sign-in";
import { z } from "zod";

export { codeLifetimeSeconds } from "@repo/sign-in";

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const locale = z.enum(["en", "fr"]);
const digits = z.string().regex(/^[0-9]{6}$/u);
const factor = z.union([digits, z.string().regex(/^[a-z0-9]{6}(-[a-z0-9]{6}){2}$/u)]);
const requestCode = z.strictObject({ email, locale });
const verifyCode = z.strictObject({ email, code: digits });
const signInPassword = z.strictObject({ email, password: z.string().min(1).max(128) });
const verifyFactor = z.strictObject({ code: factor });
const securityPath = z.enum([
  "/__pakshi/auth/request-security-code",
  "/__pakshi/auth/set-password",
  "/__pakshi/auth/enroll-mfa",
  "/__pakshi/auth/confirm-mfa",
  "/__pakshi/auth/disable-mfa",
  "/__pakshi/auth/rotate-recovery-codes",
]);
const requestSecurityCode = z.strictObject({ purpose: z.enum(["password", "enroll"]), locale });
const setPassword = z.strictObject({
  code: digits,
  password: z.string().min(12).max(128),
  factor: factor.optional(),
});
const verifyDigits = z.strictObject({ code: digits });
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
  password: { recipient: 10, total: 300 },
  factor: { recipient: 10, total: 300 },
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

type SettingsReply =
  | { ok: boolean }
  | { uri: string; secret: string }
  | { recoveryCodes: string[] };

type LoginReply = { user: SiteUser } | { mfaRequired: boolean };
type Failure = "invalid" | "limited";

function reply(
  status: number,
  body:
    | SettingsReply
    | LoginReply
    | { user: null }
    | { mfaEnabled: boolean; passwordEnabled: boolean },
  cookies?: Headers,
) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  for (const cookie of cookies?.getSetCookie() ?? []) headers.append("Set-Cookie", cookie);
  return Response.json(body, { status, headers });
}

function failure(status: number) {
  return reply(status, { ok: false });
}

function result(value: SettingsReply | Failure) {
  if (value === "invalid") return failure(400);
  if (value === "limited") return failure(429);
  return reply(200, value);
}

function login(value: (LoginReply & { headers: Headers }) | Failure) {
  if (value === "invalid" || value === "limited") return result(value);
  return reply(200, "user" in value ? { user: value.user } : { mfaRequired: true }, value.headers);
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
      const source = request.headers.get("origin");
      if ((source !== null || request.method === "POST") && source !== url.origin)
        return failure(403);
      const cookie = request.headers.get("cookie") ?? "";
      if (request.method === "GET" && url.pathname === "/__pakshi/auth/session") {
        return reply(200, { user: await directory.currentUser(cookie) });
      }
      if (request.method === "GET" && url.pathname === "/__pakshi/auth/security") {
        const session = await directory.authenticated(cookie);
        return session ? reply(200, session.security) : failure(401);
      }
      if (request.method !== "POST") return failure(404);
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
          return login(await directory.verifyCode(email, code));
        }
        case "/__pakshi/auth/sign-in-password": {
          const input = signInPassword.safeParse(await readBody(request));
          if (!input.success) return failure(400);
          const { email, password } = input.data;
          if (!(await reserve(db, "password", email))) return failure(429);
          return login(await directory.signInPassword(email, password));
        }
        case "/__pakshi/auth/verify-mfa": {
          const input = verifyFactor.safeParse(await readBody(request));
          if (!input.success) return failure(400);
          return login(
            await directory.verifyMfa(cookie, input.data.code, (email) =>
              reserve(db, "factor", email),
            ),
          );
        }
        case "/__pakshi/auth/sign-out": {
          if (!signOut.safeParse(await readBody(request)).success) return failure(400);
          return reply(200, { ok: true }, await directory.signOut(cookie));
        }
      }

      const action = securityPath.safeParse(url.pathname);
      if (!action.success) return failure(404);
      const session = await directory.authenticated(cookie);
      if (!session) return failure(401);
      const { email } = session.user;
      const body = await readBody(request);
      switch (action.data) {
        case "/__pakshi/auth/request-security-code": {
          const input = requestSecurityCode.safeParse(body);
          if (!input.success) return failure(400);
          const { purpose, locale } = input.data;
          if (purpose === "enroll" && session.security.mfaEnabled) return failure(400);
          if (!(await reserve(db, "send", email))) return failure(429);
          const code = await directory.createCode(email, purpose);
          await send({ email, locale, code });
          return reply(200, { ok: true });
        }
        case "/__pakshi/auth/set-password": {
          const input = setPassword.safeParse(body);
          if (!input.success) return failure(400);
          const { code, password, factor } = input.data;
          if (!(await reserve(db, "verify", email))) return failure(429);
          if (session.security.mfaEnabled && !(await reserve(db, "factor", email)))
            return failure(429);
          return result(await directory.setPassword(session, code, password, factor));
        }
        case "/__pakshi/auth/enroll-mfa": {
          const input = verifyDigits.safeParse(body);
          if (!input.success) return failure(400);
          if (!(await reserve(db, "verify", email))) return failure(429);
          return result(await directory.enrollMfa(session, input.data.code));
        }
        case "/__pakshi/auth/confirm-mfa": {
          const input = verifyDigits.safeParse(body);
          if (!input.success) return failure(400);
          if (!(await reserve(db, "factor", email))) return failure(429);
          const confirmed = await directory.confirmMfa(session, input.data.code);
          return confirmed === "expired" ? failure(410) : result(confirmed);
        }
        case "/__pakshi/auth/disable-mfa":
        case "/__pakshi/auth/rotate-recovery-codes": {
          const input = verifyFactor.safeParse(body);
          if (!input.success) return failure(400);
          if (!(await reserve(db, "factor", email))) return failure(429);
          return action.data === "/__pakshi/auth/disable-mfa"
            ? result(await directory.disableMfa(session, input.data.code))
            : result(await directory.rotateRecoveryCodes(session, input.data.code));
        }
      }
    } catch {
      return failure(503);
    }
  }

  return { initialize, handle, currentUser: directory.currentUser };
}
