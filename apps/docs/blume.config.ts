import { defineConfig } from "blume";

export default defineConfig({
  title: "Pakshi",
  content: { root: "../../docs" },
  description: "Build a website with Pakshi, a TypeScript framework for Cloudflare Workers.",
  deployment: { site: "https://adirishi.github.io", base: "/pakshi" },
  github: { owner: "AdiRishi", repo: "pakshi" },
  redirects: [{ from: "/", to: "/agents" }],
  theme: {
    accent: { light: "#086356", dark: "#5eead4" },
    mode: "system",
  },
});
