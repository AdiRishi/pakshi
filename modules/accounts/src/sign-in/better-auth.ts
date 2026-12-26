import { passkey } from "@better-auth/passkey";
import { forBetterAuth, openSession } from "@repo/better-auth";
import { domainsIn, isAtDomain, isOpenTo, type Join } from "@repo/definition";
import { isPlainLocalhost, visitorCookieName } from "@repo/definition/wire";
import type { SiteStorage } from "@repo/module/runtime";
import { betterAuth, type GenericEndpointContext } from "better-auth";
import { APIError } from "better-auth/api";
import { emailOTP } from "better-auth/plugins/email-otp";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { maySignIn } from "../people/may-sign-in.ts";
import { sessionLasts } from "../sessions/sessions.ts";
import { codeDigits, codeMinutes } from "./digits.ts";
import type { CodeFor } from "./stored-code.ts";

/** The only addresses of Better Auth that are served are below it, and only Google leads to one. */
export const authPath = "/pakshi/auth";

/** Whose address Google says it is. */
export interface FromGoogle {
  readonly email: string;
  /**
   * Google runs these mailboxes. It checked any other address only once, perhaps years ago, and it can
   * have a new owner since. If the site is open to the domain of the address, Google also has to name
   * that organization, because the text of an address proves nothing.
   */
  readonly isCertain: boolean;
}

export interface AuthOptions {
  readonly storage: SiteStorage;
  readonly secret: string;
  /** Its name, which a phone shows with the passkey. */
  readonly site: string;
  /** A page of the site. */
  readonly page: URL;
  /**
   * Pakshi's clock, which a test moves. Better Auth reads that of the computer, and so a code ends
   * after ten real minutes also in a test.
   */
  readonly now: number;
  readonly join: Join;
  readonly google: { readonly clientId: string; readonly clientSecret: string } | null;
  readonly onGoogle: (person: FromGoogle) => void;
  /** The account that a new session is for. */
  readonly onSession: (accountId: string) => void;
}

/** What a browser gives back once its owner has used a passkey, as `toJSON` writes it. */
export interface UsedPasskey {
  id: string;
  rawId: string;
  type: "public-key";
  response: { clientDataJSON: string; authenticatorData: string; signature: string };
  clientExtensionResults: {};
}
/** The same for a new one, for the library. `forLibrary` makes it. */
export interface MadePasskey extends Omit<UsedPasskey, "response"> {
  response: { clientDataJSON: string; attestationObject: string; transports: string[] };
}

/** What the tables say about a person, under Better Auth's names. */
const readKnown = Schema.decodeUnknownOption(
  Schema.Struct({
    email: Schema.NullOr(Schema.String),
    may_sign_in: Schema.Boolean,
    is_exception: Schema.Boolean,
    blocked_at: Schema.NullOr(Schema.Finite),
  }).pipe(
    Schema.encodeKeys({
      may_sign_in: "maySignIn",
      is_exception: "isException",
      blocked_at: "blockedAt",
    }),
  ),
);

type WithCookies<Response> = Promise<{ readonly headers: Headers; readonly response: Response }>;

/** All that we ask of Better Auth. */
export interface AuthApi {
  /** Both take any address. The one that also sends a code refuses some that exist, such as `a&b@`. */
  readonly getVerificationOTP: (asked: {
    readonly query: CodeFor;
  }) => Promise<{ readonly otp: string | null }>;
  readonly createVerificationOTP: (asked: { readonly body: CodeFor }) => Promise<string>;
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
  readonly generatePasskeyAuthenticationOptions: (asked: {
    readonly headers: Headers;
    readonly returnHeaders: true;
  }) => WithCookies<object>;
  readonly verifyPasskeyAuthentication: (asked: {
    readonly body: { response: UsedPasskey };
    readonly headers: Headers;
    readonly returnHeaders: true;
  }) => WithCookies<object>;
  readonly generatePasskeyRegistrationOptions: (asked: {
    readonly headers: Headers;
    readonly returnHeaders: true;
  }) => WithCookies<object>;
  readonly verifyPasskeyRegistration: (asked: {
    readonly body: { response: MadePasskey; readonly name: string };
    readonly headers: Headers;
    readonly returnHeaders: true;
  }) => WithCookies<{ readonly id: string }>;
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
  const { storage, secret, site, page, join, now } = options;
  const isPlain = isPlainLocalhost(page);
  const since = { createdAt: new Date(now), updatedAt: new Date(now) };
  /** What Google says about whoever comes from there now. */
  let google: FromGoogle | null = null;
  const refuseOthers = async (userId: string, ctx: GenericEndpointContext | null) => {
    const found = readKnown(await ctx?.context.internalAdapter.findUserById(userId));
    if (Option.isNone(found) || !maySignIn(join, found.value))
      throw new APIError("FORBIDDEN", { code: "NOT_INVITED" });
    if (!google || !domainsIn(join)) return;
    // They can have left the organization since they came through Google for the first time.
    const isStillThere = found.value.is_exception || isAtDomain(join, google.email.toLowerCase());
    if (!google.isCertain || !isStillThere)
      throw new APIError("FORBIDDEN", { code: "NOT_CERTAIN" });
  };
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
        isException: {
          type: "boolean",
          required: false,
          input: false,
          fieldName: "is_exception",
        },
        blockedAt: { type: "number", required: false, input: false, fieldName: "blocked_at" },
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
            if (!isOpenTo(join, user.email))
              throw new APIError("FORBIDDEN", { code: "NOT_INVITED" });
            return { data: { ...user, ...since, unfinishedSince: now } };
          },
        },
      },
      session: {
        create: {
          before: async (session, ctx) => {
            await refuseOthers(session.userId, ctx);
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
          before: async (login, ctx) => {
            // Better Auth takes the address for proven once this is saved, and staff can't correct it.
            await refuseOthers(login.userId, ctx);
            // Google's tokens open more than we need, so they aren't kept.
            return {
              data: {
                ...login,
                accessToken: undefined,
                refreshToken: undefined,
                idToken: undefined,
                accessTokenExpiresAt: undefined,
                refreshTokenExpiresAt: undefined,
                scope: undefined,
              },
            };
          },
        },
      },
    },
    socialProviders: options.google
      ? {
          google: {
            ...options.google,
            disableSignUp: join === "invited",
            prompt: "select_account",
            mapProfileToUser: ({ email, email_verified: isVerified, hd }) => {
              const address = email.toLowerCase();
              const isCertain =
                isVerified &&
                (isAtDomain(join, address)
                  ? domainsIn(join)?.includes(hd?.toLowerCase() ?? "") === true
                  : address.endsWith("@gmail.com") || hd !== undefined);
              google = { email, isCertain };
              if (isVerified) options.onGoogle(google);
              return { emailVerified: isCertain, image: undefined };
            },
          },
        }
      : {},
    plugins: [
      emailOTP({
        otpLength: codeDigits,
        expiresIn: codeMinutes * 60,
        // Our own limits count every guess, and tell a stranger from the owner. This one would end the
        // code that the owner holds, so nobody ever reaches it.
        allowedAttempts: 1_000_000,
        storeOTP: "encrypted",
        // Nothing asks for it. Our operation sends the code, because it hears if that fails.
        sendVerificationOTP: async () => {},
      }),
      passkey({
        rpID: page.hostname,
        rpName: site,
        origin: page.origin,
        // A phone that somebody has left unlocked isn't enough, and a page needn't ask who it is.
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        schema: {
          passkey: {
            modelName: "accounts_passkeys",
            fields: {
              name: "made",
              publicKey: "public_key",
              userId: "account_id",
              credentialID: "credential_id",
              deviceType: "device_type",
              backedUp: "backed_up",
              createdAt: "created_at",
            },
          },
        },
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
