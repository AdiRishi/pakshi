import { defineConfig } from "blume";

import { deployment } from "./scripts/deployment.ts";

export default defineConfig({
  title: "Pakshi",
  content: { root: "../../docs" },
  description:
    "An open-source framework for business websites on Cloudflare, built by your coding agent.",
  deployment,
  github: { owner: "AdiRishi", repo: "pakshi" },
  navigation: {
    sidebar: [
      "/",
      "/agents",
      "/what-to-use",
      "/limits",
      "/sailing-club",
      {
        label: "Pages and data",
        items: [
          "/pages",
          "/actions",
          "/content",
          "/singles",
          "/records",
          "/forms",
          "/suggestions",
          "/import",
          "/files",
          "/search",
          "/texts",
          "/blocks",
        ],
      },
      {
        label: "People and payments",
        items: [
          "/accounts",
          "/access",
          "/families",
          "/phone-bookings",
          "/payments",
          "/subscriptions",
          "/payment-providers",
        ],
      },
      {
        label: "Shop",
        items: [
          "/shop",
          "/products",
          "/cart",
          "/delivery",
          "/markets",
          "/checkout",
          "/staff-orders",
          "/orders",
          "/returns",
        ],
      },
      { label: "Existing apps", items: ["/existing-app", "/app-users", "/worker"] },
      { label: "Studio", items: ["/studio", "/roles", "/views", "/staff-language"] },
      {
        label: "Services",
        items: ["/email", "/events-and-jobs", "/webhooks-in", "/webhooks-out"],
      },
      { label: "Modules", items: ["/modules", "/module-actions", "/install-module"] },
      { label: "Running Pakshi Cloud", items: ["/host", "/organizations"] },
      {
        label: "Launch and support",
        items: ["/testing", "/deploy", "/backups", "/move", "/visits", "/faults", "/errors"],
      },
    ],
  },
  theme: {
    accent: { light: "#086356", dark: "#5eead4" },
    mode: "system",
  },
});
