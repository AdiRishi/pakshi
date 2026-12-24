import type { D1Database } from "@cloudflare/workers-types";
import type { AuthConfig } from "@repo/auth-contract/site";
import { identity, initializeDirectory, options, passwordPolicy } from "@repo/sign-in";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, freshSessionMiddleware } from "better-auth/api";
import { makeSignature } from "better-auth/crypto";
import { emailOTP } from "better-auth/plugins/email-otp";
import { twoFactor } from "better-auth/plugins/two-factor";
import { z } from "zod";

import { codeEmail, codeLifetimeSeconds } from "./code-email.js";
import { consume, initializeLimits } from "./limits.js";

export { codeLifetimeSeconds };

export interface SignInEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

interface AuthOptions {
  readonly db: D1Database;
  readonly origin: string;
  readonly secret: string;
  readonly config: AuthConfig;
  readonly send: (email: SignInEmail) => Promise<void>;
  readonly waitUntil: (promise: Promise<unknown>) => void;
  /** Whether the site also has this address. */
  readonly serves?: (origin: string) => Promise<boolean>;
}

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

function secondFactor(issuer: string) {
  const plugin = twoFactor({
    issuer,
    twoFactorTable: "site_two_factor",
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

export function makeAuth({ config, send, waitUntil, ...directory }: AuthOptions) {
  const { db, secret } = directory;
  const canonical = new URL(directory.origin);
  const settings = options("site", directory);
  const mfa = secondFactor(canonical.host);
  const undelivered = new WeakSet<Request>();

  function sendCode(to: string, code: string, headers?: Headers) {
    const languages = headers?.get("Accept-Language") ?? "";
    return send({ to, ...codeEmail(code, languages, config.codeEmails) });
  }

  async function sendReset(origin: string, email: string, headers?: Headers) {
    const { api, $context } = signIn(origin);
    // Every address gets a code, so wrong guesses are counted the same without an account.
    const code = await api.createVerificationOTP({ body: { email, type: "forget-password" } });
    const { internalAdapter } = await $context;
    if (await internalAdapter.findUserByEmail(email)) await sendCode(email, code, headers);
  }

  function signIn(origin: string) {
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
          waitUntil(sendReset(origin, email, headers).catch(() => {}));
        }),
        emailOTP({
          expiresIn: codeLifetimeSeconds,
          rateLimit: { window: 60, max: 10 },
          storeOTP: { hash: (code) => makeSignature(`site-otp:${code}`, secret) },
          async sendVerificationOTP({ email, otp }, ctx) {
            try {
              await sendCode(email, otp, ctx?.headers);
            } catch {
              if (ctx?.request) undelivered.add(ctx.request);
            }
          },
        }),
        mfa,
      ],
    });
  }

  async function serves(origin: string) {
    if (origin === canonical.origin) return true;
    if (await directory.serves?.(origin)) return true;
    const custom = await db
      .prepare("SELECT origin FROM site_auth_origin WHERE singleton = 1")
      .first<string>("origin");
    return origin === custom;
  }

  return {
    async initialize() {
      await initializeDirectory("site", db, [mfa]);
      await initializeLimits(db);
      await db.batch([
        db.prepare(`CREATE TRIGGER IF NOT EXISTS site_two_factor_sessions
          AFTER UPDATE OF twoFactorEnabled ON site_user
          WHEN NEW.twoFactorEnabled IS NOT OLD.twoFactorEnabled
          BEGIN
            DELETE FROM site_session WHERE userId = NEW.id;
          END`),
        db.prepare(`CREATE TABLE IF NOT EXISTS site_auth_origin (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          origin TEXT, revision INTEGER NOT NULL
        ) STRICT`),
        db.prepare("INSERT OR IGNORE INTO site_auth_origin VALUES (1, NULL, 0)"),
      ]);
    },

    /** Serves Better Auth's routes under `/__pakshi/auth/`. */
    async handle(request: Request) {
      const { origin } = new URL(request.url);
      if (!(await serves(origin))) return new Response(null, { status: 403 });
      const response = await signIn(origin).handler(request);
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

    async currentUser(cookie = "") {
      const session = await signIn(canonical.origin).api.getSession({
        headers: new Headers({ cookie }),
      });
      return session && identity(session.user);
    },
  };
}
