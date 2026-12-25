import { createRoute } from "@tanstack/react-router";
import { ChartNoAxesColumn } from "lucide-react";

import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

export const reportsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/reports/$report",
  component: lazyPage(() => import("./report-page.tsx"), "ReportPage"),
  staticData: {
    menu: ({ site }) =>
      site.reports.map(({ name, label }) => ({
        group: "reports",
        label,
        icon: ChartNoAxesColumn,
        link: { to: "/reports/$report", params: { report: name } },
      })),
  },
});
