import { defineConfig } from "blume";

export default defineConfig({
  title: "Pakshi",
  description:
    "Technical specification for building Pakshi. The product is not yet implemented. SDK and CLI examples describe the intended interfaces.",
  deployment: { site: "https://adirishi.github.io", base: "/pakshi" },
  github: { owner: "AdiRishi", repo: "pakshi" },
  redirects: [
    { from: "/framework/architecture", to: "/system" },
    { from: "/framework/enquiry", to: "/capabilities/forms" },
    { from: "/decisions", to: "/system" },
    { from: "/contributing/package-tree", to: "/contributing/package-map" },
  ],
  theme: {
    accent: { light: "#086356", dark: "#5eead4" },
    mode: "system",
  },
});
