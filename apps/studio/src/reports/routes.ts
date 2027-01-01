import { usageDays } from "@repo/definition/wire";
import { createRoute } from "@tanstack/react-router";
import { ChartNoAxesColumn, ChartLine, Gauge } from "lucide-react";
import * as z from "zod/mini";

import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

export const reportsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/reports/$report",
  component: lazyPage(() => import("./report-page.tsx"), "ReportPage"),
  staticData: {
    menu: ({ site }) =>
      site.reports.map(({ name, label }) => ({
        part: "reports",
        label,
        icon: ChartNoAxesColumn,
        link: { to: "/reports/$report", params: { report: name } },
      })),
  },
});

export const visitPeriods = ["today", "week", "month", "year"] as const;
const visitAddress = z.object({
  explore: z.catch(z.optional(z.boolean()), undefined),
  period: z.catch(z.optional(z.enum(visitPeriods)), undefined),
});

export const visitsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/visits",
  validateSearch: (search: z.input<typeof visitAddress>) => visitAddress.parse(search),
  component: lazyPage(() => import("./visits.tsx"), "VisitsPage"),
  staticData: {
    menu: ({ names }) => [
      {
        part: "reports",
        page: "visits",
        label: names.visits,
        icon: ChartLine,
        link: { to: "/visits" },
      },
    ],
  },
});

const usageAddress = z.object({
  days: z.catch(z.optional(z.int().check(z.gte(1), z.lte(usageDays.maximum))), undefined),
});

export const usageRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/usage",
  validateSearch: (search: z.input<typeof usageAddress>) => usageAddress.parse(search),
  component: lazyPage(() => import("./usage.tsx"), "UsagePage"),
  staticData: {
    isHere: ({ canReadUsage }) => canReadUsage,
    menu: ({ names }) => [
      { part: "reports", label: names.usage, icon: Gauge, link: { to: "/usage" } },
    ],
  },
});
