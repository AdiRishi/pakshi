import type { AuthApi, AuthConfig } from "@repo/auth-contract/site";
import type { ClientOptions } from "pakshi/server";

export type {
  AuthApi as AuthBinding,
  AuthConfig,
  CodeEmail,
  SiteUser,
} from "@repo/auth-contract/site";

export class SignInRequired extends Error {
  override readonly name = "SignInRequired";

  constructor() {
    super("Sign in to continue.");
  }
}

export function auth(options: Omit<AuthConfig, "id"> = {}) {
  return {
    ...options,
    id: "auth" as const,
    client(binding: AuthApi, { cookie }: ClientOptions = {}) {
      const currentUser = () => binding.authUser(cookie);
      return {
        /** Answers a request whose path starts with `/__pakshi/auth/`. */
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
