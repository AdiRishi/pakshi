import type { SiteStorage } from "@repo/module/runtime";
import { betterAuth } from "better-auth";
import { createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { twoFactor } from "better-auth/plugins/two-factor";
import * as z from "zod";

import { forBetterAuth } from "./database.ts";
import { isMadeFor, readMadeKeys } from "./made-keys.ts";

export interface AuthOptions {
  readonly storage: SiteStorage;
  readonly secret: string;
  /** The Runtime's own address, as this request used it. */
  readonly origin: string;
  /** The Worker in front has made them of the passwords in this request. */
  readonly madeKeys: NonNullable<ReturnType<typeof readMadeKeys>>;
}

const day = 86_400;
/**
 * Fourteen days after the last use. Whoever works on the site every week stays signed in, and a
 * forgotten computer is signed out before a holiday ends. It can be this long because every call
 * reads the session again, so removing somebody or changing a password ends it at once.
 */
const sessionSeconds = 14 * day;

/** For somebody who has just proved who they are in another way than with a password. */
const openSession = createAuthEndpoint.serverOnly(
  { method: "POST", body: z.object({ userId: z.string() }) },
  async (ctx) => {
    const { internalAdapter } = ctx.context;
    const user = await internalAdapter.findUserById(ctx.body.userId);
    if (!user) throw new Error("There is no such member of staff.");
    const session = await internalAdapter.createSession(user.id);
    await setSessionCookie(ctx, { session, user });
    return { token: session.token };
  },
);

/** On `http://` a browser refuses the prefix, which keeps other addresses from setting a cookie. */
export const cookiePrefix = (origin: string) =>
  `${origin.startsWith("https:") ? "__Host-" : ""}pakshi-staff`;

export const cookieAttributes = (origin: string) =>
  ({ secure: origin.startsWith("https:"), sameSite: "strict", httpOnly: true, path: "/" }) as const;

/**
 * Better Auth for one request. It starts reading its options at once, and one request in a Worker
 * can't wait for another's promise, so an instance never outlives its request. Making one takes a
 * quarter of a millisecond.
 *
 * Its own routes aren't served. Only the calls of this module use it, so an update of the library
 * can't open a new way in.
 */
export const openAuth = ({ storage, secret, origin, madeKeys }: AuthOptions) =>
  betterAuth({
    database: forBetterAuth(storage),
    secret,
    baseURL: origin,
    user: {
      modelName: "staff_users",
      additionalFields: {
        role: { type: "string", required: true, input: false },
        getsEmails: { type: "boolean", required: true, input: false },
        language: { type: ["en", "fr"], required: false, input: false },
      },
    },
    session: {
      modelName: "staff_sessions",
      expiresIn: sessionSeconds,
      updateAge: day,
      cookieCache: { enabled: false },
      additionalFields: {
        forDeveloper: { type: "boolean", required: true, input: false, defaultValue: false },
      },
    },
    account: { modelName: "staff_accounts" },
    verification: { modelName: "staff_verifications" },
    // Accounts are only made by accepting an invitation.
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      password: {
        // Better Auth only asks for one of these so that an unknown address takes as long.
        hash: async () => "",
        verify: async ({ hash }) => madeKeys.some(isMadeFor(hash)),
      },
    },
    plugins: [
      twoFactor({ twoFactorTable: "staff_authenticators" }),
      { id: "pakshi-staff", endpoints: { openSession } },
    ],
    advanced: {
      database: { joins: true, validateSchema: false },
      // Its `__Secure-` prefix would take the place of the stricter `__Host-`.
      useSecureCookies: false,
      cookiePrefix: cookiePrefix(origin),
      defaultCookieAttributes: cookieAttributes(origin),
      ipAddress: { disableIpTracking: true },
    },
    telemetry: { enabled: false },
    // Pakshi logs what fails, without the addresses that these messages can hold.
    logger: { disabled: true },
  });

export type Auth = ReturnType<typeof openAuth>;
