import { createRoute } from "@tanstack/react-router";
import { House } from "lucide-react";

import { shellRoute } from "../shell/route.ts";
import { HomePage } from "./home-page.tsx";

export const homeRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/",
  component: HomePage,
  staticData: {
    menu: ({ t }) => [{ part: "home", label: t("menu.home"), icon: House, link: { to: "/" } }],
  },
});
