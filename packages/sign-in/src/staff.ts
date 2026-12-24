import { betterAuth } from "better-auth";
import { isAPIError } from "better-auth/api";
import { makeSignature } from "better-auth/crypto";
import { getMigrations } from "better-auth/db/migration";

import {
  identity,
  options,
  passwordPolicy,
  sessionTriggers,
  tables,
  type Directory,
} from "./directory.ts";

const names = {
  user: "staff_user",
  account: "staff_account",
  session: "staff_session",
  verification: "staff_verification",
  cookie: "staff",
};

export async function initializeSignIn(db: D1Database) {
  const plan = await getMigrations({ ...tables(names), database: db });
  if (plan.schemaProblems.length) throw new Error(plan.schemaProblems.join("\n"));
  await plan.runMigrations();
  const triggers = [
    ...sessionTriggers(names, "staff"),
    `CREATE TRIGGER staff_replace_reset
      AFTER INSERT ON staff_verification WHEN NEW.identifier GLOB 'reset:*'
      BEGIN
        DELETE FROM staff_verification WHERE value = NEW.value AND id <> NEW.id
          AND identifier GLOB 'reset:*';
      END`,
  ];
  // A new version may change a trigger, so installing one replaces it.
  await db.batch(
    triggers.flatMap((sql) => [
      db.prepare(`DROP TRIGGER IF EXISTS ${sql.split(" ")[2]}`),
      db.prepare(sql),
    ]),
  );
}

interface Credentials {
  readonly email: string;
  readonly password: string;
}

export function makeSignIn(directory: Directory) {
  const { api, $ERROR_CODES: codes } = betterAuth({
    ...options(names, directory, "strict"),
    emailAndPassword: passwordPolicy,
  });

  async function signIn({ email, password }: Credentials) {
    try {
      const { response, headers } = await api.signInEmail({
        body: { email, password },
        returnHeaders: true,
      });
      return { user: identity(response.user), headers };
    } catch (error) {
      if (!isAPIError(error)) throw error;
      if (error.statusCode === 400 || error.body?.code === codes.INVALID_EMAIL_OR_PASSWORD.code) {
        return null;
      }
      throw error;
    }
  }

  return {
    signIn,
    async accept({ email, name: input, password }: Credentials & { readonly name: string }) {
      const name = input.trim();
      if (!name) return signIn({ email, password });
      try {
        const { response, headers } = await api.signUpEmail({
          body: { email, name, password },
          returnHeaders: true,
        });
        return { user: identity(response.user), headers };
      } catch (error) {
        if (!isAPIError(error)) throw error;
        // Concurrent sign-ups can hit D1's unique constraint after Better Auth checks the email.
        if (error.statusCode === 422) return signIn({ email, password });
        if (error.statusCode === 400) return null;
        throw error;
      }
    },
    async getSession(headers: Headers) {
      const session = await api.getSession({ headers });
      return session ? identity(session.user) : null;
    },
    /** Ends every other session. A wrong current password gives `null`. */
    async changePassword(headers: Headers, currentPassword: string, newPassword: string) {
      try {
        const body = { currentPassword, newPassword, revokeOtherSessions: true };
        return await api.changePassword({ body, headers, returnHeaders: true });
      } catch (error) {
        if (isAPIError(error) && error.body?.code === codes.INVALID_PASSWORD.code) return null;
        throw error;
      }
    },
    /** Whether this is the password of the person who is signed in. A wrong one gives `null`. */
    async confirmPassword(headers: Headers, password: string) {
      try {
        return await api.verifyPassword({ body: { password }, headers });
      } catch (error) {
        if (isAPIError(error) && error.body?.code === codes.INVALID_PASSWORD.code) return null;
        throw error;
      }
    },
    async signOut(headers: Headers) {
      const result = await api.signOut({ headers, returnHeaders: true });
      return result.headers;
    },
  };
}

export function passwordRecovery(directory: Directory, member: { id: string; email: string }) {
  const settings = options(names, directory, "strict");
  let issued: { token: string } | null = null;
  const { api, $ERROR_CODES: codes } = betterAuth({
    ...settings,
    verification: {
      ...settings.verification,
      storeIdentifier: {
        hash: async (identifier) =>
          `reset:${member.id}:${await makeSignature(identifier, directory.secret)}`,
      },
    },
    emailAndPassword: {
      ...passwordPolicy,
      resetPasswordTokenExpiresIn: 30 * 60,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ token }) {
        issued = { token };
      },
    },
  });
  return {
    async issue() {
      await api.requestPasswordReset({ body: { email: member.email } });
      return issued;
    },
    async reset(token: string, password: string) {
      try {
        await api.resetPassword({ body: { token, newPassword: password } });
        return true;
      } catch (error) {
        if (isAPIError(error) && error.body?.code === codes.INVALID_TOKEN.code) return false;
        throw error;
      }
    },
  };
}
