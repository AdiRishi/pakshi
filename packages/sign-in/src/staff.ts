import { betterAuth } from "better-auth";
import { isAPIError } from "better-auth/api";

import { identity, initializeDirectory, options, type Directory } from "./directory.ts";

export function initializeSignIn(db: D1Database) {
  return initializeDirectory("staff", db);
}

interface Credentials {
  readonly email: string;
  readonly password: string;
}

export function makeSignIn(directory: Directory) {
  const { api, $ERROR_CODES: codes } = betterAuth({
    ...options("staff", directory),
    emailAndPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 },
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
    async signOut(headers: Headers) {
      const result = await api.signOut({ headers, returnHeaders: true });
      return result.headers;
    },
  };
}
