import { betterAuth } from "better-auth";
import { isAPIError } from "better-auth/api";
import { getCookies } from "better-auth/cookies";
import { makeSignature } from "better-auth/crypto";
import { emailOTP } from "better-auth/plugins/email-otp";

import { identity, initializeDirectory, options, type Directory } from "./directory.ts";

export const codeLifetimeSeconds = 300;

export function initializeSiteSignIn(db: D1Database) {
  return initializeDirectory("site", db);
}

export function makeSiteSignIn(directory: Directory) {
  const settings = options("site", directory);
  const sessionCookie = getCookies(settings).sessionToken.name;
  const { api, $ERROR_CODES: codes } = betterAuth({
    ...settings,
    plugins: [
      emailOTP({
        expiresIn: codeLifetimeSeconds,
        otpLength: 6,
        allowedAttempts: 3,
        storeOTP: { hash: (code) => makeSignature(`site-otp:${code}`, directory.secret) },
        // Better Auth swallows delivery errors in this hook. Issue the code server-side
        // and await delivery separately so the visitor can retry a failed send.
        sendVerificationOTP: () => {
          throw new Error("Use createVerificationOTP for site sign-in.");
        },
      }),
    ],
  });

  function sessionHeaders(cookie: string) {
    const token = cookie
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${sessionCookie}=`));
    return token ? new Headers({ cookie: token }) : new Headers();
  }

  async function currentUser(cookie = "") {
    const headers = sessionHeaders(cookie);
    if (!headers.has("cookie")) return null;
    const session = await api.getSession({ headers });
    return session ? identity(session.user) : null;
  }

  return {
    currentUser,
    createCode(email: string) {
      return api.createVerificationOTP({ body: { email, type: "sign-in" } });
    },
    async verifyCode(email: string, otp: string) {
      try {
        const { response, headers } = await api.signInEmailOTP({
          body: { email, otp },
          returnHeaders: true,
        });
        return { user: identity(response.user), headers };
      } catch (error) {
        if (!isAPIError(error)) throw error;
        switch (error.body?.code) {
          case codes.INVALID_OTP.code:
          case codes.OTP_EXPIRED.code:
            return "invalid";
          case codes.TOO_MANY_ATTEMPTS.code:
            return "limited";
          default:
            throw error;
        }
      }
    },
    async signOut(cookie: string) {
      const result = await api.signOut({ headers: sessionHeaders(cookie), returnHeaders: true });
      // Better Auth clears cookies even if deleting the stored session failed.
      if (await currentUser(cookie)) throw new Error("Session revocation failed.");
      return result.headers;
    },
  };
}
