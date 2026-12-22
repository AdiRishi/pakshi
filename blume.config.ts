import { defineConfig } from "blume";

export default defineConfig({
  title: "Pakshi",
  description: "Architecture, design decisions, and implementation roadmap for Pakshi.",
  deployment: { site: "https://adirishi.github.io", base: "/pakshi" },
  github: { owner: "AdiRishi", repo: "pakshi" },
  banner: {
    content: "Pakshi is in development. The product APIs are proposals.",
    link: { text: "Run the local experiments", href: "/experiments" },
    dismissible: true,
  },
  theme: {
    accent: { light: "#086356", dark: "#5eead4" },
    mode: "system",
  },
});
