import { auth, type SiteUser } from "@pakshi/auth";
import { createAuthClient } from "@pakshi/auth/client";
import { defineSite, type Client } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

const config = defineSite({ modules: { members: auth() } });

export async function profile(binding: RuntimeBinding, request: Request) {
  const site: Client<typeof config> = createClient(
    config,
    { PAKSHI: binding },
    {
      cookie: request.headers.get("Cookie") ?? undefined,
    },
  );
  const user: SiteUser = await site.members.requireUser();
  return user.email;
}

export async function rejectInvalidCalls(site: Client<typeof config>) {
  // @ts-expect-error The site uses the members alias.
  await site.auth.currentUser();
  // @ts-expect-error Staff access belongs to the staff API.
  await site.members.requireStaff();
  // @ts-expect-error Only requireUser guarantees a signed-in user.
  const user: SiteUser = await site.members.currentUser();
  // @ts-expect-error The site never receives a session token on the user.
  return user.token;
}

export async function signIn(email: string, otp: string) {
  const visitors = createAuthClient();
  const { data, error } = await visitors.signIn.emailOtp({ email, otp });
  if (error) return error.code;
  if ("twoFactorRedirect" in data) return "second factor";
  const { backupCodes } = await visitors.twoFactor.generateBackupCodes({
    fetchOptions: { throw: true },
  });
  // @ts-expect-error Only the plugins the Runtime installs are available.
  await visitors.passkey.addPasskey();
  return { email: data.user.email, backupCodes };
}

auth({ codeEmails: { fr: { subject: "Votre code", text: "Votre code est {code}." } } });
// @ts-expect-error An email without the code is useless.
auth({ codeEmails: { fr: { subject: "Votre code", text: "Votre code est prêt." } } });
