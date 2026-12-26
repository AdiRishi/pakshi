/** Valid while the website builds and runs locally. The command fills these in before upload. */
export const organization = {
  name: "Example Organization",
  domains: ["pakshi-organization.example"],
  email: "pakshi@pakshi-sender.example",
  signInWith: ["email"],
  look: { accent: "#14569b", background: "#fefdfb", text: "#201f1d" },
} as const;
