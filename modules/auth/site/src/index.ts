import type { AuthApi } from "@repo/auth-contract/site";
import type { ClientOptions } from "pakshi/server";

export type { AuthApi as AuthBinding, AuthConfig, SiteUser } from "@repo/auth-contract/site";

export class SignInRequired extends Error {
  override readonly name = "SignInRequired";

  constructor() {
    super("Sign in to continue.");
  }
}

export function auth() {
  return {
    id: "auth" as const,
    client(binding: AuthApi, { cookie }: ClientOptions = {}) {
      const currentUser = () => binding.authUser(cookie);
      return {
        handle(request: Request) {
          return binding.authHandle(request);
        },
        currentUser,
        async requireUser() {
          const user = await currentUser();
          if (!user) throw new SignInRequired();
          return user;
        },
      };
    },
  };
}
