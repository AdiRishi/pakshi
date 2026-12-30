/** The CLI replaces the entire join rule in both the site definition and the Worker. */
export const templateDomain = "pakshi-installation.example";
export const consoleJoin: "anyone" | { readonly domains: readonly [string, ...string[]] } = {
  domains: [templateDomain],
};

/** The CLI replaces the local console name, sender and colors in each build. */
export const installationSettings = {
  name: "Example Console",
  email: "pakshi@pakshi-sender.example",
  signInWith: ["email"],
  look: { accent: "#14569b", background: "#fefdfb", text: "#201f1d" },
} as const;
