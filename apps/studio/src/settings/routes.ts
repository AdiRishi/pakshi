import { createRoute } from "@tanstack/react-router";
import { Settings2 } from "lucide-react";

import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

export const settingsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/settings",
  component: lazyPage(() => import("./settings-page.tsx"), "SettingsPage"),
  staticData: {
    menu: ({ areas, t }) =>
      areas.includes("settings")
        ? [
            {
              group: "manage",
              label: t("settings.title"),
              icon: Settings2,
              link: { to: "/settings" },
            },
          ]
        : [],
  },
});
