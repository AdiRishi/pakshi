/** What is different in each installation. */
export const organization = {
  /** Its first team gets this name too. */
  name: "Arishi",
  /** Whoever has an address there can sign in. Everybody else needs an invitation. */
  domains: ["arishi.dev"],
  /** Its domain has to be set up in Cloudflare Email Service, in the account of this site. */
  email: "cloud@mail.arishi.dev",
  /** `["email", "google"]` needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. */
  signInWith: ["email"],
} as const satisfies {
  readonly name: string;
  readonly domains: readonly [string, ...string[]];
  readonly email: string;
  readonly signInWith: readonly ("email" | "google")[];
};
