import type { D1Database } from "@cloudflare/workers-types";
import type { AuthOptions } from "@repo/auth-contract/site";
import { identity, options, passwordPolicy } from "@repo/sign-in";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import {
  APIError,
  createAuthMiddleware,
  freshSessionMiddleware,
  sessionMiddleware,
} from "better-auth/api";
import { makeSignature } from "better-auth/crypto";
import { emailOTP } from "better-auth/plugins/email-otp";
import { twoFactor } from "better-auth/plugins/two-factor";
import { z } from "zod";

import type { Visitor } from "./accounts.js";
import { codeEmail, codeLifetimeSeconds } from "./code-email.js";
import { consume } from "./limits.js";
import { names, twoFactorTable } from "./tables.js";

interface SignInOptions extends AuthOptions {
  readonly db: D1Database;
  readonly origin: string;
  readonly serves: (origin: string) => Promise<boolean>;
  readonly secret: string;
  /** Resolves to the reason if the email did not go out. */
  readonly send: (email: {
    readonly to: string;
    readonly subject: string;
    readonly text: string;
  }) => Promise<string | null>;
  /** Tells staff about a sign-in code that did not go out. */
  readonly countFailure: (reason: string) => Promise<void>;
}

/** What a request can ask the Runtime to do. */
interface Work {
  /** Runs work once the reply is on its way. */
  readonly after: (work: () => Promise<void>) => void;
  /** Deletes the account and saves the site's event in one commit. */
  readonly remove: (visitor: Visitor) => Promise<void>;
}

/** For calls that only read or make codes. */
const noWork: Work = {
  after() {},
  async remove() {
    throw new Error("Only a visitor's own request can delete an account.");
  },
};

const recentSignInSeconds = 10 * 60;

const emailAddress = z.string().toLowerCase().pipe(z.email());

const resetPath = "/email-otp/request-password-reset";
const deletePath = "/delete-user";

const passwordLimit = { action: "password", window: 300, max: 10 };

const recipientLimits = new Map([
  ["/email-otp/send-verification-otp", { action: "code", window: 300, max: 3 }],
  [resetPath, { action: "code", window: 300, max: 3 }],
  ["/sign-in/email", passwordLimit],
]);

/** Counts one attempt for this address, and refuses it beyond the limit. */
async function spend(db: D1Database, address: string, limit: typeof passwordLimit) {
  const key = `${limit.action}|${address.toLowerCase()}`;
  const { allowed, retryAfter } = await consume(db, key, limit);
  if (allowed) return;
  throw new APIError(
    "TOO_MANY_REQUESTS",
    { code: "TOO_MANY_REQUESTS", message: "Too many requests. Please try again later." },
    { "X-Retry-After": String(retryAfter) },
  );
}

function isSignIn({ path = "" }) {
  return path.startsWith("/sign-in/");
}

export function secondFactor(issuer: string) {
  const plugin = twoFactor({
    issuer,
    twoFactorTable,
    allowPasswordless: true,
    // A trusted device would sign in with one factor.
    trustDeviceMaxAge: 0,
  });
  return {
    ...plugin,
    hooks: {
      // The plugin challenges password sign-in only and lets an emailed code through.
      after: plugin.hooks.after.map((hook) => ({ ...hook, matcher: isSignIn })),
    },
  };
}

function protections(db: D1Database, sendReset: (email: string, headers?: Headers) => void) {
  return {
    id: "pakshi",
    hooks: {
      before: [
        {
          matcher: ({ path = "" }) => path === "/email-otp/send-verification-otp",
          handler: createAuthMiddleware(async ({ body }) => {
            if (body?.type !== "sign-in")
              throw new APIError("BAD_REQUEST", { code: "INVALID_TYPE", message: "Invalid type" });
          }),
        },
        {
          matcher: ({ path = "", request }) => request !== undefined && recipientLimits.has(path),
          handler: createAuthMiddleware(async ({ path, body }) => {
            const limit = recipientLimits.get(path);
            if (limit) await spend(db, String(body?.email), limit);
          }),
        },
        {
          // Answer before looking for the account, so neither the reply nor its timing reveals one.
          matcher: ({ path, request }) => request !== undefined && path === resetPath,
          handler: createAuthMiddleware(async ({ body, headers, json }) => {
            const email = emailAddress.safeParse(body?.email);
            if (!email.success)
              throw new APIError("BAD_REQUEST", {
                code: "INVALID_EMAIL",
                message: "Invalid email",
              });
            sendReset(email.data, headers);
            return json({ success: true });
          }),
        },
        {
          // Without a password, these change or reveal the second factor on a session alone.
          matcher: ({ path = "" }) =>
            path.startsWith("/two-factor/") && !path.startsWith("/two-factor/verify-"),
          handler: createAuthMiddleware({ use: [freshSessionMiddleware] }, async (ctx) => {
            const { session } = ctx.context;
            if (session && ctx.body?.password) await spend(db, session.user.email, passwordLimit);
          }),
        },
        {
          // A stolen session must not allow more guesses than the sign-in page.
          matcher: ({ path }) => path === "/change-password",
          handler: createAuthMiddleware({ use: [sessionMiddleware] }, async ({ context }) =>
            spend(db, context.session.user.email, passwordLimit),
          ),
        },
        {
          // Better Auth takes a recent sign-in or the password. Deleting an account needs both.
          matcher: ({ path }) => path === deletePath,
          handler: createAuthMiddleware({ use: [freshSessionMiddleware] }, async (ctx) => {
            const { internalAdapter, session } = ctx.context;
            if (!session) return;
            if (ctx.body?.password) return spend(db, session.user.email, passwordLimit);
            const account = await internalAdapter.findCredentialAccount(session.user.id);
            if (account?.password)
              throw new APIError("BAD_REQUEST", {
                code: "INVALID_PASSWORD",
                message: "Invalid password",
              });
          }),
        },
      ],
      after: [
        {
          // Enrolment can finish after Better Auth read the user and before it saved the session.
          matcher: isSignIn,
          handler: createAuthMiddleware(async ({ context }) => {
            const { newSession, internalAdapter } = context;
            const user = newSession && (await internalAdapter.findUserById(newSession.user.id));
            if (user) context.setNewSession({ ...newSession, user });
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}

export function openSignIn({
  codeEmails,
  send,
  countFailure,
  serves,
  ...directory
}: SignInOptions) {
  const { db, secret } = directory;
  const canonical = new URL(directory.origin);
  const settings = options(names, directory, "lax");
  const mfa = secondFactor(canonical.host);
  const undelivered = new WeakSet<Request>();

  function sendCode(to: string, code: string, headers?: Headers) {
    const languages = headers?.get("Accept-Language") ?? "";
    return send({ to, ...codeEmail(code, languages, codeEmails) });
  }

  async function sendReset(origin: string, email: string, headers?: Headers) {
    const { api, $context } = betterAuthAt(origin, noWork);
    // Every address gets a code, so wrong guesses are counted the same without an account.
    const code = await api.createVerificationOTP({ body: { email, type: "forget-password" } });
    const { internalAdapter } = await $context;
    // Only an account gets this email, so counting a failure would show staff that it exists.
    if (await internalAdapter.findUserByEmail(email)) await sendCode(email, code, headers);
  }

  function betterAuthAt(origin: string, { after, remove }: Work) {
    return betterAuth({
      ...settings,
      baseURL: origin,
      basePath: "/__pakshi/auth",
      logger: { disabled: true },
      disabledPaths: [
        "/email-otp/verify-email",
        "/forget-password/email-otp",
        "/verify-password",
        "/delete-user/callback",
      ],
      user: {
        ...settings.user,
        // Better Auth then finds nothing left to delete, and clears the cookies.
        deleteUser: { enabled: true, beforeDelete: ({ id, email }) => remove({ id, email }) },
      },
      session: { ...settings.session, freshAge: recentSignInSeconds },
      emailAndPassword: { ...passwordPolicy, disableSignUp: true },
      advanced: {
        ...settings.advanced,
        ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      },
      rateLimit: {
        enabled: true,
        customStorage: { consume: (key, rule) => consume(db, key, rule) },
        customRules: { "/get-session": false, [deletePath]: { window: 10, max: 3 } },
      },
      plugins: [
        protections(db, (email, headers) => {
          after(() => sendReset(origin, email, headers));
        }),
        emailOTP({
          expiresIn: codeLifetimeSeconds,
          rateLimit: { window: 60, max: 10 },
          storeOTP: { hash: (code) => makeSignature(`site-otp:${code}`, secret) },
          async sendVerificationOTP({ email, otp }, ctx) {
            const failure = await sendCode(email, otp, ctx?.headers);
            if (failure === null) return;
            await countFailure(failure);
            if (ctx?.request) undelivered.add(ctx.request);
          },
        }),
        mfa,
      ],
    });
  }

  return {
    /** Serves Better Auth's routes under `/__pakshi/auth/`. */
    async handle(request: Request, work: Work) {
      const { origin } = new URL(request.url);
      if (!(await serves(origin))) return new Response(null, { status: 403 });
      const response = await betterAuthAt(origin, work).handler(request);
      // Better Auth reports success even when the email failed.
      if (undelivered.has(request)) {
        return Response.json(
          { code: "EMAIL_NOT_SENT", message: "The email could not be sent. Try again later." },
          { status: 503 },
        );
      }
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    },

    async currentUser(cookie: string) {
      const session = await betterAuthAt(canonical.origin, noWork).api.getSession({
        headers: new Headers({ cookie }),
      });
      return session && identity(session.user);
    },
  };
}
