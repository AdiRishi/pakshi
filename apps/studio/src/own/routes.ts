import { createRoute } from "@tanstack/react-router";
import { PanelsTopLeft } from "lucide-react";

import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

export const ownPagesRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/own/$page",
  component: lazyPage(() => import("./page.tsx"), "OwnPage"),
  staticData: {
    menu: ({ site, language }) =>
      site.pages.map(({ name, label }) => ({
        part: "own",
        label: typeof label === "string" ? label : label[language],
        icon: PanelsTopLeft,
        link: { to: "/own/$page", params: { page: name } },
      })),
  },
});
