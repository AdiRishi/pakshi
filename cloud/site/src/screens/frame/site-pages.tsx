import type { Place } from "@repo/ui";
import { Link, useMatches } from "@tanstack/react-router";
import {
  Boxes,
  ChartNoAxesColumn,
  Database,
  Eye,
  Globe,
  KeyRound,
  LayoutDashboard,
  LockKeyhole,
  Settings,
  TriangleAlert,
} from "lucide-react";

import type { openSite } from "../../pages/site";
import { useWords } from "../../words";
import { words } from "./words";

/** The pages of a site, for the menu, and for the tabs of a phone. */
export function useSitePages(
  site: Awaited<ReturnType<typeof openSite>> | undefined,
): readonly Place[] {
  const text = useWords(words);
  const here = useMatches({ select: (matches) => matches.at(-1)?.routeId });
  if (!site) return [];
  const { name, permissions } = site;
  const params = { name };
  const pages = [
    {
      label: text.overview,
      to: "/sites/$name",
      icon: <LayoutDashboard aria-hidden />,
      allowed: true,
    },
    {
      label: text.previews,
      to: "/sites/$name/previews",
      icon: <Eye aria-hidden />,
      allowed: permissions.includes("previews.read"),
    },
    {
      label: text.releases,
      to: "/sites/$name/releases",
      icon: <Boxes aria-hidden />,
      allowed: permissions.includes("releases.read"),
    },
    {
      label: text.problems,
      to: "/sites/$name/failures",
      icon: <TriangleAlert aria-hidden />,
      allowed: permissions.includes("failures.read"),
    },
    {
      label: text.domains,
      to: "/sites/$name/domains",
      icon: <Globe aria-hidden />,
      allowed: permissions.includes("domains.read"),
    },
    {
      label: text.secrets,
      to: "/sites/$name/secrets",
      icon: <LockKeyhole aria-hidden />,
      allowed: permissions.includes("secrets.read"),
    },
    {
      label: text.keys,
      to: "/sites/$name/keys",
      icon: <KeyRound aria-hidden />,
      allowed: permissions.includes("deployKeys.manage"),
    },
    {
      label: text.records,
      to: "/sites/$name/records",
      icon: <Database aria-hidden />,
      allowed: permissions.includes("data.export") || permissions.includes("data.rewind"),
    },
    {
      label: text.usage,
      to: "/sites/$name/usage",
      icon: <ChartNoAxesColumn aria-hidden />,
      allowed: true,
    },
    {
      label: text.settings,
      to: "/sites/$name/settings",
      icon: <Settings aria-hidden />,
      allowed: true,
    },
  ] as const;
  return pages
    .filter(({ allowed }) => allowed)
    .map(({ label, icon, to }) => ({
      label,
      icon,
      link: <Link to={to} params={params} activeOptions={{ exact: true, includeSearch: false }} />,
      isHere: here === `/_app${to}${to === "/sites/$name" ? "/" : ""}`,
    }));
}
