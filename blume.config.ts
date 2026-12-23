import { defineConfig } from "blume";

export default defineConfig({
  title: "Pakshi",
  description:
    "Technical specification for Pakshi, which gives coding agents everything they need behind a website. Nothing described here has been built yet.",
  deployment: { site: "https://adirishi.github.io", base: "/pakshi" },
  github: { owner: "AdiRishi", repo: "pakshi" },
  redirects: [
    { from: "/framework/architecture", to: "/system" },
    { from: "/framework/enquiry", to: "/capabilities/forms" },
    { from: "/contributing/package-tree", to: "/contributing/package-map" },
  ],
  theme: {
    accent: { light: "#086356", dark: "#5eead4" },
    mode: "system",
  },
});
