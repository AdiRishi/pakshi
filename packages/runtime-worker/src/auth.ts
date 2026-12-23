import { codeLifetimeSeconds, makeAuth, type CodeMessage } from "@pakshi/auth-runtime";
import type { StaffBindings } from "@repo/staff-api";

export interface AuthBindings extends StaffBindings {
  readonly SITE_AUTH_SECRET?: string;
  readonly AUTH_EMAIL?: SendEmail;
  readonly AUTH_EMAIL_FROM?: string;
  readonly MODE?: string;
}

function testMailbox(db: D1Database) {
  return {
    initialize: async () => {
      await db
        .prepare(`CREATE TABLE IF NOT EXISTS test_auth_messages (
        email TEXT PRIMARY KEY, locale TEXT NOT NULL, code TEXT NOT NULL, expires INTEGER NOT NULL
      ) STRICT`)
        .run();
    },
    send: async ({ email, locale, code }: CodeMessage) => {
      await db.batch([
        db.prepare("DELETE FROM test_auth_messages WHERE expires<=unixepoch()"),
        db
          .prepare("INSERT OR REPLACE INTO test_auth_messages VALUES(?,?,?,unixepoch()+?)")
          .bind(email, locale, code, codeLifetimeSeconds),
      ]);
    },
    list: async () => {
      const { results } = await db
        .prepare(
          "SELECT email, locale, code FROM test_auth_messages WHERE expires>unixepoch() ORDER BY rowid DESC",
        )
        .all<CodeMessage>();
      return { messages: results };
    },
  };
}

function sender(binding: SendEmail | undefined, from: string | undefined) {
  if (!binding || !from)
    throw new Error("Connect Cloudflare Email Service to send verification codes.");
  return async ({ email, code, locale }: CodeMessage) => {
    const minutes = codeLifetimeSeconds / 60;
    const message =
      locale === "fr"
        ? {
            subject: "Votre code de vérification",
            text: `Votre code de vérification est ${code}. Il expire dans ${minutes} minutes. Ne communiquez jamais ce code. Si vous ne l'avez pas demandé, ignorez cet e-mail.`,
          }
        : {
            subject: "Your verification code",
            text: `Your verification code is ${code}. It expires in ${minutes} minutes. Never share this code. If you didn't request it, ignore this email.`,
          };
    await binding.send({ from, to: email, ...message });
  };
}

export function siteAuth(env: AuthBindings) {
  if (!env.CONFIG.auth) return;
  const { DB: db, SITE_AUTH_SECRET: secret, SITE_ORIGIN: origin } = env;
  if (!secret || !origin) throw new Error("Missing site sign-in configuration.");
  const mailbox = env.MODE === "simulated" ? testMailbox(db) : undefined;
  const auth = makeAuth({
    db,
    origin,
    secret,
    send: mailbox?.send ?? sender(env.AUTH_EMAIL, env.AUTH_EMAIL_FROM),
  });
  return { auth, mailbox };
}
