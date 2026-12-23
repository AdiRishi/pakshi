import { betterAuth, type User } from "better-auth";
import { isAPIError } from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";

const directory = {
  user: { modelName: "staff_user" },
  account: { modelName: "staff_account" },
  session: {
    modelName: "staff_session",
    cookieCache: { enabled: false },
    disableSessionRefresh: true,
  },
  verification: { modelName: "staff_verification" },
};

export async function initializeSignIn(db: D1Database) {
  const plan = await getMigrations({ ...directory, database: db });
  if (plan.schemaProblems.length) throw new Error(plan.schemaProblems.join("\n"));
  await plan.runMigrations();
}

interface Directory {
  readonly db: D1Database;
  readonly origin: string;
  readonly secret: string;
}

interface Credentials {
  readonly email: string;
  readonly password: string;
}

function identity({ id, email, name }: User) {
  return { id, email, name };
}

export function makeSignIn({ db, origin, secret }: Directory) {
  const { protocol, port } = new URL(origin);
  const secure = protocol === "https:";
  const prefix = secure ? "__Host-pakshi-staff" : "pakshi-staff";
  const { api, $ERROR_CODES: codes } = betterAuth({
    ...directory,
    database: db,
    baseURL: origin,
    trustedOrigins: [origin],
    secret,
    emailAndPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 },
    advanced: {
      database: { joins: true },
      // Better Auth's automatic __Secure- prefix would override the stricter __Host- prefix.
      useSecureCookies: false,
      cookiePrefix: port ? `${prefix}-${port}` : prefix,
      defaultCookieAttributes: { secure, sameSite: "strict" },
    },
    telemetry: { enabled: false },
    logger: { level: "error" },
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
