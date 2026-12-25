import { createRoute } from "@tanstack/react-router";
import { House } from "lucide-react";

import { shellRoute } from "../shell/route.ts";
import { TodayPage } from "./today-page.tsx";

export const todayRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/",
  component: TodayPage,
  staticData: {
    menu: ({ t }) => [{ part: "home", label: t("menu.today"), icon: House, link: { to: "/" } }],
  },
});
