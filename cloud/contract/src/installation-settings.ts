/** The CLI replaces the entire join rule in both the site definition and the Worker. */
export const templateDomain = "pakshi-installation.example";
interface Registration {
  readonly join: "anyone" | { readonly domains: readonly [string, ...string[]] };
}
const registration: Registration = { join: { domains: [templateDomain] } };

/** The CLI replaces the console settings in each build. */
export const installationSettings = {
  ...registration,
  name: "Example Console",
  email: "pakshi@pakshi-sender.example",
  signInWith: ["email"],
  look: { accent: "#14569b", background: "#fefdfb", text: "#201f1d" },
} as const;
