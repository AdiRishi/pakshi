import { betterAuth } from "better-auth";
import { isAPIError } from "better-auth/api";
import { makeSignature } from "better-auth/crypto";

import {
  identity,
  initializeDirectory,
  options,
  signInWithPassword,
  type Directory,
} from "./directory.ts";

const passwordPolicy = { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 };

export async function initializeSignIn(db: D1Database) {
  await initializeDirectory("staff", db);
  await db.batch([
    db.prepare(`CREATE TRIGGER IF NOT EXISTS staff_replace_reset
      AFTER INSERT ON staff_verification WHEN NEW.identifier GLOB 'reset:*'
      BEGIN
        DELETE FROM staff_verification WHERE value = NEW.value AND id <> NEW.id
          AND identifier GLOB 'reset:*';
      END`),
    // Better Auth revokes before the password write. D1 can admit a sign-in between the two.
    db.prepare(`CREATE TRIGGER IF NOT EXISTS staff_revoke_sessions
      AFTER UPDATE OF password ON staff_account
      BEGIN
        DELETE FROM staff_session WHERE userId = NEW.userId;
      END`),
  ]);
}

interface Credentials {
  readonly email: string;
  readonly password: string;
}

export function makeSignIn(directory: Directory) {
  const { api, $ERROR_CODES: codes } = betterAuth({
    ...options("staff", directory),
    emailAndPassword: passwordPolicy,
  });

  async function signIn({ email, password }: Credentials) {
    try {
      const login = await signInWithPassword("staff", directory.db, email, () =>
        api.signInEmail({ body: { email, password }, returnHeaders: true }),
      );
      return login && { user: identity(login.response.user), headers: login.headers };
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
    async signOut(headers: Headers) {
      const result = await api.signOut({ headers, returnHeaders: true });
      return result.headers;
    },
  };
}

export function passwordRecovery(directory: Directory, member: { id: string; email: string }) {
  const settings = options("staff", directory);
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
