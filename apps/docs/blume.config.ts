import { defineConfig } from "blume";

export default defineConfig({
  title: "Pakshi",
  content: { root: "../../docs" },
  description:
    "Technical specification for Pakshi, a TypeScript framework for building and operating websites on Cloudflare Workers.",
  deployment: { site: "https://adirishi.github.io", base: "/pakshi" },
  github: { owner: "AdiRishi", repo: "pakshi" },
  redirects: [
    { from: "/framework/architecture", to: "/system" },
    { from: "/framework/enquiry", to: "/capabilities/forms" },
    { from: "/contributing/package-tree", to: "/contributing/workspaces" },
    { from: "/contributing/package-map", to: "/contributing/workspaces" },
  ],
  theme: {
    accent: { light: "#086356", dark: "#5eead4" },
    mode: "system",
  },
});
