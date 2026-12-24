import type { D1Database } from "@cloudflare/workers-types";
import type { AuthOptions } from "@repo/auth-contract/site";
import { identity, options, passwordPolicy } from "@repo/sign-in";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, freshSessionMiddleware } from "better-auth/api";
import { makeSignature } from "better-auth/crypto";
import { emailOTP } from "better-auth/plugins/email-otp";
import { twoFactor } from "better-auth/plugins/two-factor";
import { z } from "zod";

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

/** Runs work once the reply is on its way. */
type After = (work: () => Promise<void>) => void;

const recentSignInSeconds = 10 * 60;

const emailAddress = z.string().toLowerCase().pipe(z.email());

const resetPath = "/email-otp/request-password-reset";

const recipientLimits = new Map([
  ["/email-otp/send-verification-otp", { action: "code", window: 300, max: 3 }],
  [resetPath, { action: "code", window: 300, max: 3 }],
  ["/sign-in/email", { action: "password", window: 300, max: 10 }],
]);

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
            if (!limit) return;
            const recipient = String(body?.email).toLowerCase();
            const { allowed, retryAfter } = await consume(
              db,
              `${limit.action}|${recipient}`,
              limit,
            );
            if (allowed) return;
            throw new APIError(
              "TOO_MANY_REQUESTS",
              { code: "TOO_MANY_REQUESTS", message: "Too many requests. Please try again later." },
              { "X-Retry-After": String(retryAfter) },
            );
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
          handler: createAuthMiddleware({ use: [freshSessionMiddleware] }, async () => {}),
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
    const { api, $context } = betterAuthAt(origin, () => {});
    // Every address gets a code, so wrong guesses are counted the same without an account.
    const code = await api.createVerificationOTP({ body: { email, type: "forget-password" } });
    const { internalAdapter } = await $context;
    // Only an account gets this email, so counting a failure would show staff that it exists.
    if (await internalAdapter.findUserByEmail(email)) await sendCode(email, code, headers);
  }

  function betterAuthAt(origin: string, after: After) {
    return betterAuth({
      ...settings,
      baseURL: origin,
      basePath: "/__pakshi/auth",
      logger: { disabled: true },
      disabledPaths: ["/email-otp/verify-email", "/forget-password/email-otp", "/verify-password"],
      session: { ...settings.session, freshAge: recentSignInSeconds },
      emailAndPassword: { ...passwordPolicy, disableSignUp: true },
      advanced: {
        ...settings.advanced,
        ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      },
      rateLimit: {
        enabled: true,
        customStorage: { consume: (key, rule) => consume(db, key, rule) },
        customRules: { "/get-session": false },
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
    async handle(request: Request, after: After) {
      const { origin } = new URL(request.url);
      if (!(await serves(origin))) return new Response(null, { status: 403 });
      const response = await betterAuthAt(origin, after).handler(request);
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
      const session = await betterAuthAt(canonical.origin, () => {}).api.getSession({
        headers: new Headers({ cookie }),
      });
      return session && identity(session.user);
    },
  };
}
