import type { BetterAuthOptions } from "better-auth";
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

export async function initializeDirectory(name: DirectoryName, database: D1Database) {
  const plan = await getMigrations({ ...tables(name), database });
  if (plan.schemaProblems.length) throw new Error(plan.schemaProblems.join("\n"));
  await plan.runMigrations();
}

export function options(name: DirectoryName, { db, origin, secret }: Directory) {
  const { protocol, port } = new URL(origin);
  const secure = protocol === "https:";
  const prefix = `${secure ? "__Host-" : ""}pakshi-${name}`;
  return {
    ...tables(name),
    database: db,
    baseURL: origin,
    trustedOrigins: [origin],
    secret,
    advanced: {
      database: { joins: true },
      // Better Auth's automatic __Secure- prefix would override the stricter __Host- prefix.
      useSecureCookies: false,
      cookiePrefix: port ? `${prefix}-${port}` : prefix,
      defaultCookieAttributes: { secure, sameSite: name === "staff" ? "strict" : "lax" },
    },
    telemetry: { enabled: false },
    logger: { level: "error" },
  } satisfies BetterAuthOptions;
}

export async function signInWithPassword<T extends { response: { token: string } }>(
  name: DirectoryName,
  db: D1Database,
  email: string,
  authenticate: () => Promise<T>,
) {
  const credential = db
    .prepare(`SELECT a.password FROM ${name}_account a JOIN ${name}_user u ON a.userId = u.id
      WHERE u.email = ? AND a.providerId = 'credential' AND a.accountId = u.id`)
    .bind(email.toLowerCase());
  const before = await credential.first<string>("password");
  const result = await authenticate();
  // A reset can finish revoking sessions between password verification and session creation.
  if (before && before === (await credential.first<string>("password"))) return result;
  await db.prepare(`DELETE FROM ${name}_session WHERE token = ?`).bind(result.response.token).run();
  return null;
}

interface Identity {
  id: string;
  email: string;
  name: string;
}

export function identity({ id, email, name }: Identity) {
  return { id, email, name };
}
