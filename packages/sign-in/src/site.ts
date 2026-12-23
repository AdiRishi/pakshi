import { betterAuth } from "better-auth";
import { isAPIError } from "better-auth/api";
import { getCookies } from "better-auth/cookies";
import { makeSignature } from "better-auth/crypto";
import { emailOTP } from "better-auth/plugins/email-otp";

import { identity, initializeDirectory, options, type Directory } from "./directory.ts";
import { codeLifetimeSeconds, factors, initializeFactors } from "./factors.ts";

export { codeLifetimeSeconds };

export async function initializeSiteSignIn(db: D1Database) {
  await initializeDirectory("site", db);
  await initializeFactors(db);
}

const purposes = {
  login: "sign-in",
  password: "forget-password",
  enroll: "email-verification",
} as const;

export function makeSiteSignIn(directory: Directory) {
  const settings = options("site", directory);
  const sessionCookie = getCookies(settings).sessionToken.name;
  const mfa = factors(directory);
  const { api, $ERROR_CODES: codes } = betterAuth({
    ...settings,
    logger: { disabled: true },
    account: { ...settings.account, accountLinking: { enabled: false } },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      requireEmailVerification: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },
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

  function sessionToken(cookie: string) {
    return cookie
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${sessionCookie}=`))
      ?.slice(sessionCookie.length + 1);
  }

  function sessionHeaders(token: string) {
    return new Headers({ cookie: `${sessionCookie}=${token}` });
  }

  async function authenticated(cookie: string) {
    const token = sessionToken(cookie);
    if (!token || token.startsWith("pending-")) return null;
    const session = await api.getSession({ headers: sessionHeaders(token) });
    if (!session) return null;
    const user = identity(session.user);
    const visitor = { ...user, sessionId: session.session.id };
    const status = await mfa.status(visitor);
    if (!status || (status.mfaEnabled && !status.verified)) return null;
    return {
      user,
      visitor,
      security: { passwordEnabled: !!status.passwordEnabled, mfaEnabled: !!status.mfaEnabled },
    };
  }

  async function currentUser(cookie = "") {
    return (await authenticated(cookie))?.user ?? null;
  }

  async function proof<T>(verify: () => Promise<T>) {
    try {
      return await verify();
    } catch (error) {
      if (!isAPIError(error)) throw error;
      switch (error.body?.code) {
        case codes.INVALID_EMAIL_OR_PASSWORD.code:
        case codes.EMAIL_NOT_VERIFIED.code:
        case codes.INVALID_OTP.code:
        case codes.OTP_EXPIRED.code:
          return "invalid" as const;
        case codes.TOO_MANY_ATTEMPTS.code:
          return "limited" as const;
        default:
          throw error;
      }
    }
  }

  async function signIn(
    primary: () => Promise<{
      response: { token: string };
      headers: Headers;
    } | null>,
  ) {
    const result = await proof(primary);
    if (!result) return "invalid";
    if (result === "invalid" || result === "limited") return result;
    const { response, headers } = result;
    const cookie = headers.getSetCookie().find((value) => value.startsWith(`${sessionCookie}=`));
    if (!cookie) throw new Error("Missing session cookie.");
    const user = await currentUser(cookie);
    if (user) return { user, headers };
    // Withhold the signed cookie until the second factor has been consumed.
    const pending = await mfa.challenge(response.token, cookie);
    if (!pending) return "invalid";
    const secure = settings.advanced.defaultCookieAttributes.secure ? "; Secure" : "";
    return {
      mfaRequired: true,
      headers: new Headers({
        "Set-Cookie": `${sessionCookie}=${pending}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${codeLifetimeSeconds}${secure}`,
      }),
    };
  }

  type Session = NonNullable<Awaited<ReturnType<typeof authenticated>>>;

  return {
    currentUser,
    authenticated,
    createCode(email: string, purpose: keyof typeof purposes = "login") {
      return api.createVerificationOTP({ body: { email, type: purposes[purpose] } });
    },
    verifyCode(email: string, otp: string) {
      return signIn(() => api.signInEmailOTP({ body: { email, otp }, returnHeaders: true }));
    },
    signInPassword(email: string, password: string) {
      return signIn(async () => {
        const before = await mfa.passwordHash(email);
        const result = await api.signInEmail({ body: { email, password }, returnHeaders: true });
        // A reset can finish revoking sessions between password verification and session creation.
        if (before && before === (await mfa.passwordHash(email))) return result;
        await mfa.discardSession(result.response.token);
        return null;
      });
    },
    async verifyMfa(cookie: string, code: string, reserve: (email: string) => Promise<boolean>) {
      const pending = sessionToken(cookie);
      if (!pending?.startsWith("pending-")) return "invalid";
      const attempt = await mfa.attempt(pending);
      if (attempt === "invalid" || attempt === "limited") return attempt;
      if (!(await reserve(attempt.visitor.email))) return "limited";
      const result = await mfa.verify(attempt.visitor, code, { kind: "login", hash: attempt.hash });
      if (result === "invalid") return result;
      const signed = await mfa.sessionCookie(pending);
      const user = await currentUser(signed);
      if (!user) return "invalid";
      return { user, headers: new Headers({ "Set-Cookie": signed }) };
    },
    async setPassword(
      { visitor, security }: Session,
      otp: string,
      password: string,
      factor?: string,
    ) {
      const { email } = visitor;
      if (security.mfaEnabled !== (factor !== undefined)) return "invalid";
      const checked = await proof(() =>
        api.checkVerificationOTP({ body: { email, otp, type: purposes.password } }),
      );
      if (checked === "invalid" || checked === "limited") return checked;
      if (
        factor !== undefined &&
        (await mfa.verify(visitor, factor, { kind: "password" })) === "invalid"
      ) {
        return "invalid";
      }
      if (!(await mfa.beginPasswordChange(visitor, security.mfaEnabled))) return "invalid";
      const reset = await proof(() =>
        api.resetPasswordEmailOTP({ body: { email, otp, password } }),
      );
      if (reset === "invalid" || reset === "limited") return reset;
      await mfa.finishPasswordChange(visitor);
      return { ok: true };
    },
    async enrollMfa({ visitor, security }: Session, otp: string) {
      if (security.mfaEnabled) return "invalid";
      const verified = await proof(() =>
        api.verifyEmailOTP({ body: { email: visitor.email, otp } }),
      );
      if (verified === "invalid" || verified === "limited") return verified;
      return mfa.enroll(visitor);
    },
    confirmMfa({ visitor }: Session, code: string) {
      return mfa.confirm(visitor, code);
    },
    async disableMfa({ visitor }: Session, code: string) {
      const result = await mfa.verify(visitor, code, { kind: "disable" });
      return result === "invalid" ? result : { ok: true };
    },
    rotateRecoveryCodes({ visitor }: Session, code: string) {
      return mfa.verify(visitor, code, { kind: "rotate" });
    },
    async signOut(cookie: string) {
      const token = sessionToken(cookie);
      if (token?.startsWith("pending-")) await mfa.cancel(token);
      const result = await api.signOut({
        headers: sessionHeaders(token ?? ""),
        returnHeaders: true,
      });
      // Better Auth clears cookies even if deleting the stored session failed.
      if (await currentUser(cookie)) throw new Error("Session revocation failed.");
      return result.headers;
    },
  };
}
