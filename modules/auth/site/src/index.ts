import type { AuthConfig, SiteUser } from "@repo/auth-contract/site";
import type { Connection } from "pakshi";

export type { AuthConfig, CodeEmail, SiteUser } from "@repo/auth-contract/site";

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
    client(connection: Connection) {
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
  };
}
