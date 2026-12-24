import type { AuthOptions, SiteUser } from "@repo/auth-contract/site";
import { defineSiteModule } from "pakshi";

export type { AuthOptions, CodeEmail, SiteUser } from "@repo/auth-contract/site";

export class SignInRequired extends Error {
  override readonly name = "SignInRequired";

  constructor() {
    super("Sign in to continue.");
  }
}

/** Lets visitors sign in. It sends their codes through the Email module, so add `email()` too. */
export function auth(options: AuthOptions = {}) {
  return defineSiteModule({
    id: "auth",
    runtime: "@pakshi/auth-runtime",
    options,
    client(connection) {
      const currentUser = () => connection.invoke<SiteUser | null>("currentUser", null);
      return {
        /** Answers a request whose path starts with `/__pakshi/auth/`. */
        handle(request: Request) {
          return connection.request(request);
        },
        currentUser,
        async requireUser() {
          const user = await currentUser();
          if (!user) throw new SignInRequired();
          return user;
        },
      };
    },
  });
}
