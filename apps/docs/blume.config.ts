import { defineConfig } from "blume";

export default defineConfig({
  title: "Pakshi",
  content: { root: "../../docs" },
  description:
    "An open-source framework for business websites on Cloudflare, built by your coding agent.",
  deployment: { site: "https://adirishi.github.io", base: "/pakshi" },
  github: { owner: "AdiRishi", repo: "pakshi" },
  theme: {
    accent: { light: "#086356", dark: "#5eead4" },
    mode: "system",
  },
});
