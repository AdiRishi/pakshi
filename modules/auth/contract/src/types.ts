/** The words of a sign-in email. `{code}` and `{minutes}` are replaced when it is sent. */
export interface CodeEmail {
  readonly subject: string;
  readonly text: `${string}{code}${string}`;
}

export interface AuthConfig {
  readonly id: "auth";
  /** Sign-in emails by language tag, such as `fr`. English is built in and used for the rest. */
  readonly codeEmails?: Readonly<Record<string, CodeEmail>>;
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
