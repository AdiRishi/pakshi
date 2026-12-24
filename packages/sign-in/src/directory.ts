import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { getMigrations } from "better-auth/db/migration";

type DirectoryName = "staff" | "site";

export interface Directory {
  readonly db: D1Database;
  readonly origin: string;
  readonly secret: string;
}

function tables(name: DirectoryName) {
  return {
    user: { modelName: `${name}_user` },
    account: { modelName: `${name}_account` },
    session: {
      modelName: `${name}_session`,
      cookieCache: { enabled: false },
      disableSessionRefresh: true,
    },
    verification: { modelName: `${name}_verification` },
  };
}

export async function initializeDirectory(
  name: DirectoryName,
  database: D1Database,
  plugins: BetterAuthPlugin[] = [],
) {
  const plan = await getMigrations({ ...tables(name), plugins, database });
  if (plan.schemaProblems.length) throw new Error(plan.schemaProblems.join("\n"));
  await plan.runMigrations();
  // Better Auth revokes before the password write. D1 can admit a sign-in between the two.
  const revokeSessions = (trigger: string, event: string) =>
    database.prepare(`CREATE TRIGGER IF NOT EXISTS ${name}_${trigger}
      AFTER ${event} ON ${name}_account
      BEGIN
        DELETE FROM ${name}_session WHERE userId = NEW.userId;
      END`);
  await database.batch([
    revokeSessions("password_set", "INSERT"),
    revokeSessions("password_changed", "UPDATE OF password"),
  ]);
}

/** Withholds a session when the password changed after Better Auth checked it. */
function rejectSupersededPasswords(name: DirectoryName, db: D1Database) {
  const checked = new WeakMap<object, string | null>();
  const credential = (email: string) =>
    db
      .prepare(`SELECT a.password FROM ${name}_account a JOIN ${name}_user u ON a.userId = u.id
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

export function options(name: DirectoryName, { db, origin, secret }: Directory) {
  const { protocol, port } = new URL(origin);
  const secure = protocol === "https:";
  const prefix = `${secure ? "__Host-" : ""}pakshi-${name}`;
  return {
    ...tables(name),
    database: db,
    baseURL: origin,
    secret,
    hooks: rejectSupersededPasswords(name, db),
    advanced: {
      // Deployment validates the schema. Checking it here adds queries to every request.
      database: { joins: true, validateSchema: false },
      // Better Auth's automatic __Secure- prefix would override the stricter __Host- prefix.
      useSecureCookies: false,
      cookiePrefix: port ? `${prefix}-${port}` : prefix,
      defaultCookieAttributes: { secure, sameSite: name === "staff" ? "strict" : "lax" },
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
