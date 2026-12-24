import { codeLifetimeSeconds, makeAuth, type SignInEmail } from "@pakshi/auth-runtime";
import type { BuiltinConfig } from "@repo/module-plan";
import { waitUntil } from "cloudflare:workers";

import { servesSite } from "./deployments.ts";

export interface AuthBindings {
  readonly DB: D1Database;
  readonly SITE_ORIGIN?: string;
  readonly SITE_AUTH_SECRET?: string;
  readonly AUTH_EMAIL?: SendEmail;
  readonly AUTH_EMAIL_FROM?: string;
  readonly MODE?: string;
  readonly STAFF_ORIGIN?: string;
}

function testMailbox(db: D1Database) {
  return {
    initialize: async () => {
      await db
        .prepare(`CREATE TABLE IF NOT EXISTS test_auth_messages (
        email TEXT PRIMARY KEY, subject TEXT NOT NULL, text TEXT NOT NULL, expires INTEGER NOT NULL
      ) STRICT`)
        .run();
    },
    send: async ({ to, subject, text }: SignInEmail) => {
      await db.batch([
        db.prepare("DELETE FROM test_auth_messages WHERE expires<=unixepoch()"),
        db
          .prepare("INSERT OR REPLACE INTO test_auth_messages VALUES(?,?,?,unixepoch()+?)")
          .bind(to, subject, text, codeLifetimeSeconds),
      ]);
    },
    list: async () => {
      const { results } = await db
        .prepare(
          "SELECT email, subject, text FROM test_auth_messages WHERE expires>unixepoch() ORDER BY rowid DESC",
        )
        .all<{ email: string; subject: string; text: string }>();
      return { messages: results };
    },
  };
}

function sender(binding: SendEmail | undefined, from: string | undefined) {
  if (!binding || !from)
    throw new Error("Connect Cloudflare Email Service to send verification codes.");
  return async (email: SignInEmail) => {
    await binding.send({ from, ...email });
  };
}

export function siteAuth(env: AuthBindings, { auth: config }: BuiltinConfig) {
  if (!config) return;
  const { DB: db, SITE_AUTH_SECRET: secret, SITE_ORIGIN: origin } = env;
  if (!secret || !origin) throw new Error("Missing site sign-in configuration.");
  const mailbox = env.MODE === "simulated" ? testMailbox(db) : undefined;
  const auth = makeAuth({
    config,
    db,
    origin,
    secret,
    send: mailbox?.send ?? sender(env.AUTH_EMAIL, env.AUTH_EMAIL_FROM),
    waitUntil,
    ...(env.STAFF_ORIGIN && { serves: (address: string) => servesSite(db, address) }),
  });
  return { auth, mailbox };
}
