import { forBetterAuth, openSession } from "@repo/better-auth";
import type { SiteDefinition } from "@repo/definition";
import { isPlainLocalhost, visitorCookieName } from "@repo/definition/wire";
import type { SiteStorage } from "@repo/module/runtime";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { emailOTP } from "better-auth/plugins/email-otp";

import { sessionLasts } from "../sessions/sessions.ts";
import { codeDigits, codeMinutes } from "./digits.ts";

/** The only addresses of Better Auth that are served are below it, and only Google leads to one. */
export const authPath = "/pakshi/auth";

/** Whose address Google says it is. */
export interface FromGoogle {
  readonly email: string;
  /**
   * Google runs these mailboxes. It checked any other address only once, perhaps years ago, and it can
   * have a new owner since.
   */
  readonly isCertain: boolean;
}

export interface AuthOptions {
  readonly storage: SiteStorage;
  readonly secret: string;
  /** A page of the site. */
  readonly page: URL;
  /**
   * Pakshi's clock, which a test moves. Better Auth reads that of the computer, and so a code ends
   * after ten real minutes also in a test.
   */
  readonly now: number;
  readonly join: NonNullable<SiteDefinition["accounts"]>["join"];
  readonly google: { readonly clientId: string; readonly clientSecret: string } | null;
  readonly onCode: (code: string) => void;
  readonly onGoogle: (person: FromGoogle) => void;
  /** The account that a new session is for. */
  readonly onSession: (accountId: string) => void;
}

type WithCookies<Response> = Promise<{ readonly headers: Headers; readonly response: Response }>;

/** All that we ask of Better Auth. */
export interface AuthApi {
  readonly sendVerificationOTP: (asked: {
    readonly body: { readonly email: string; readonly type: "sign-in" };
    readonly headers: Headers;
  }) => Promise<{ readonly success: boolean }>;
  readonly signInEmailOTP: (asked: {
    readonly body: { readonly email: string; readonly otp: string };
    readonly headers: Headers;
    readonly returnHeaders: true;
  }) => WithCookies<{ readonly user: { readonly id: string } }>;
  readonly signInSocial: (asked: {
    readonly body: {
      readonly provider: "google";
      readonly callbackURL: string;
      readonly errorCallbackURL: string;
      readonly disableRedirect: true;
    };
    readonly headers: Headers;
    readonly returnHeaders: true;
  }) => WithCookies<{ readonly url?: string | undefined }>;
  readonly callbackOAuth: (asked: {
    readonly method: "GET";
    readonly params: { readonly id: "google" };
    readonly query: { readonly [name: string]: string };
    readonly headers: Headers;
    readonly asResponse: true;
  }) => Promise<Response>;
  readonly openSession: (asked: {
    readonly body: { readonly userId: string };
    readonly returnHeaders: true;
  }) => WithCookies<{ readonly token: string }>;
}

const times = { createdAt: "created_at", updatedAt: "updated_at" } as const;
/** The longest that browsers allow. The session itself ends earlier if nobody uses it. */
const cookieSeconds = 400 * 86_400;

/**
 * Better Auth for one request of a visitor. Its own addresses aren't served, except the one to which
 * Google comes back. So an update of the library can't open a new way in.
 */
export const openAuth = (options: AuthOptions): { readonly api: AuthApi } => {
  const { storage, secret, page, join, google, now } = options;
  const isPlain = isPlainLocalhost(page);
  const since = { createdAt: new Date(now), updatedAt: new Date(now) };
  return betterAuth({
    database: forBetterAuth(storage),
    secret,
    baseURL: page.origin,
    basePath: authPath,
    user: {
      modelName: "accounts",
      fields: { emailVerified: "email_proven", ...times },
      additionalFields: {
        maySignIn: { type: "boolean", required: false, input: false, fieldName: "may_sign_in" },
        unfinishedSince: {
          type: "number",
          required: false,
          input: false,
          fieldName: "unfinished_since",
        },
      },
    },
    session: {
      modelName: "accounts_sessions",
      fields: { userId: "account_id", expiresAt: "expires_at", ...times },
      expiresIn: cookieSeconds,
      cookieCache: { enabled: false },
    },
    account: {
      modelName: "accounts_logins",
      fields: {
        providerId: "provider",
        accountId: "provider_account_id",
        userId: "account_id",
        ...times,
      },
      updateAccountOnSignIn: false,
      // Nobody could sign in as a person whose address isn't proven. So nobody can have prepared
      // such an account as a trap, and it belongs to whoever proves the address.
      accountLinking: { enabled: true, requireLocalEmailVerified: false },
    },
    verification: { modelName: "accounts_codes", fields: { expiresAt: "expires_at", ...times } },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (!user.emailVerified) throw new APIError("FORBIDDEN", { code: "NOT_CERTAIN" });
            return { data: { ...user, ...since, unfinishedSince: now } };
          },
        },
      },
      session: {
        create: {
          before: async (session, ctx) => {
            const person = await ctx?.context.internalAdapter.findUserById(session.userId);
            const maySignIn = person && "maySignIn" in person && person.maySignIn === true;
            if (join === "invited" && !maySignIn)
              throw new APIError("FORBIDDEN", { code: "NOT_INVITED" });
            const expiresAt = new Date(now + sessionLasts);
            // Where somebody is and with what is nobody's business, until a page shows it to them.
            return {
              data: { ...session, ...since, expiresAt, ipAddress: undefined, userAgent: undefined },
            };
          },
          after: async ({ userId }) => options.onSession(userId),
        },
      },
      account: {
        create: {
          // Google's tokens open more than we need, so they aren't kept.
          before: async (login) => ({
            data: {
              ...login,
              accessToken: undefined,
              refreshToken: undefined,
              idToken: undefined,
              accessTokenExpiresAt: undefined,
              refreshTokenExpiresAt: undefined,
              scope: undefined,
            },
          }),
        },
      },
    },
    socialProviders: google
      ? {
          google: {
            ...google,
            disableSignUp: join === "invited",
            prompt: "select_account",
            mapProfileToUser: ({ email, email_verified: isVerified, hd }) => {
              const isCertain =
                isVerified && (email.toLowerCase().endsWith("@gmail.com") || hd !== undefined);
              if (isVerified) options.onGoogle({ email, isCertain });
              return { emailVerified: isCertain, image: undefined };
            },
          },
        }
      : {},
    plugins: [
      emailOTP({
        otpLength: codeDigits,
        expiresIn: codeMinutes * 60,
        // More than one network may try, so that a stranger can't use up the tries of the owner.
        allowedAttempts: 10,
        storeOTP: "encrypted",
        // A stranger who asks for a code for the same address doesn't end the one that is on its way.
        resendStrategy: "reuse",
        disableSignUp: join === "invited",
        // It catches what goes wrong here and says that the code is sent, so our operation sends it.
        sendVerificationOTP: async ({ otp }) => options.onCode(otp),
      }),
      { id: "pakshi-accounts", endpoints: { openSession } },
    ],
    advanced: {
      database: { validateSchema: false },
      // Its `__Secure-` prefix would take the place of the stricter `__Host-`.
      useSecureCookies: false,
      cookiePrefix: `${isPlain ? "" : "__Host-"}pakshi-auth`,
      cookies: { session_token: { name: visitorCookieName("session", page) } },
      defaultCookieAttributes: { secure: !isPlain, sameSite: "lax", httpOnly: true, path: "/" },
      ipAddress: { disableIpTracking: true },
    },
    // Pakshi counts by itself, also what doesn't come through an address of Better Auth.
    rateLimit: { enabled: false },
    telemetry: { enabled: false },
    logger: { disabled: true },
  });
};
