/** The CLI replaces the local console name, domains, sender and colors in each build. */
export const installationSettings = {
  name: "Example Console",
  domains: ["pakshi-installation.example"],
  email: "pakshi@pakshi-sender.example",
  signInWith: ["email"],
  look: { accent: "#14569b", background: "#fefdfb", text: "#201f1d" },
} as const;
