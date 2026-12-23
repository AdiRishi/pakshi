export interface AuthConfig {
  readonly id: "auth";
}

export interface SiteUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
}

export interface AuthApi {
  authHandle(request: Request): Promise<Response>;
  authUser(cookie?: string): Promise<SiteUser | null>;
}
