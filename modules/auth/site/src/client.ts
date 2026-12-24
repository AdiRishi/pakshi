import { createAuthClient as createClient } from "better-auth/client";
import { emailOTPClient, twoFactorClient } from "better-auth/client/plugins";

/** Better Auth's browser client for this site's visitors. */
export function createAuthClient() {
  return createClient({
    basePath: "/__pakshi/auth",
    plugins: [emailOTPClient(), twoFactorClient()],
    fetchOptions: {
      onRequest({ headers }) {
        // The Runtime writes sign-in emails in this language.
        const { lang } = document.documentElement;
        if (lang) headers.set("Accept-Language", lang);
      },
    },
  });
}
