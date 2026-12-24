import type { BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";

/** The names one group of accounts uses, so staff and visitors stay apart in one database. */
export interface Names {
  readonly user: string;
  readonly account: string;
  readonly session: string;
  readonly verification: string;
  readonly cookie: string;
}

export interface Directory {
  readonly db: D1Database;
  readonly origin: string;
  readonly secret: string;
}

export function tables({ user, account, session, verification }: Names) {
  return {
    user: { modelName: user },
    account: { modelName: account },
    session: { modelName: session, cookieCache: { enabled: false }, disableSessionRefresh: true },
    verification: { modelName: verification },
  };
}

/** Better Auth revokes before the password write. D1 can admit a sign-in between the two. */
export function sessionTriggers({ account, session }: Names, prefix: string) {
  const revoke = (trigger: string, event: string) =>
    `CREATE TRIGGER ${prefix}_${trigger}
      AFTER ${event} ON ${account}
      BEGIN
        DELETE FROM ${session} WHERE userId = NEW.userId;
      END` as const;
  return [
    revoke("password_set", "INSERT"),
    revoke("password_changed", "UPDATE OF password"),
  ] as const;
}

/** Withholds a session when the password changed after Better Auth checked it. */
function rejectSupersededPasswords({ user, account }: Names, db: D1Database) {
  const checked = new WeakMap<object, string | null>();
  const credential = (email: string) =>
    db
      .prepare(`SELECT a.password FROM ${account} a JOIN ${user} u ON a.userId = u.id
        WHERE u.email = ? AND a.providerId = 'credential' AND a.accountId = u.id`)
      .bind(email.toLowerCase())
      .first<string>("password");
  return {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-in/email") return;
      checked.set(ctx.context, await credential(String(ctx.body?.email)));
    }),
    after: createAuthMiddleware(async (ctx) => {
      const login = ctx.path === "/sign-in/email" && ctx.context.newSession;
      if (!login || checked.get(ctx.context) === (await credential(login.user.email))) return;
      await ctx.context.internalAdapter.deleteSession(login.session.token);
      deleteSessionCookie(ctx);
      ctx.context.setNewSession(null);
      throw new APIError("UNAUTHORIZED", {
        code: "INVALID_EMAIL_OR_PASSWORD",
        message: "Invalid email or password",
      });
    }),
  };
}

export function options(
  names: Names,
  { db, origin, secret }: Directory,
  sameSite: "strict" | "lax",
) {
  const { protocol, port } = new URL(origin);
  const secure = protocol === "https:";
  const prefix = `${secure ? "__Host-" : ""}pakshi-${names.cookie}`;
  return {
    ...tables(names),
    database: db,
    baseURL: origin,
    secret,
    hooks: rejectSupersededPasswords(names, db),
    advanced: {
      // Deployment validates the schema. Checking it here adds queries to every request.
      database: { joins: true, validateSchema: false },
      // Better Auth's automatic __Secure- prefix would override the stricter __Host- prefix.
      useSecureCookies: false,
      cookiePrefix: port ? `${prefix}-${port}` : prefix,
      defaultCookieAttributes: { secure, sameSite },
    },
    telemetry: { enabled: false },
    logger: { level: "error" },
  } satisfies BetterAuthOptions;
}

export const passwordPolicy = { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 };

interface Identity {
  id: string;
  email: string;
  name: string;
}

export function identity({ id, email, name }: Identity) {
  return { id, email, name };
}
