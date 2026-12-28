import type { Place } from "@repo/ui";
import { Link, useLocation } from "@tanstack/react-router";
import {
  Boxes,
  Database,
  Eye,
  Globe,
  KeyRound,
  LayoutDashboard,
  LockKeyhole,
  Settings,
  TriangleAlert,
} from "lucide-react";

import { useWords } from "../../words";
import { words } from "./words";

/** The pages of a site, for the menu, and for the tabs of a phone. */
export function useSitePages(name: string): readonly Place[] {
  const text = useWords(words);
  const { pathname } = useLocation();
  const params = { name };
  const pages = [
    {
      label: text.overview,
      link: <Link to="/sites/$name" params={params} activeOptions={{ exact: true }} />,
      icon: <LayoutDashboard aria-hidden />,
      path: "",
    },
    {
      label: text.previews,
      link: <Link to="/sites/$name/previews" params={params} />,
      icon: <Eye aria-hidden />,
      path: "/previews",
    },
    {
      label: text.releases,
      link: <Link to="/sites/$name/releases" params={params} />,
      icon: <Boxes aria-hidden />,
      path: "/releases",
    },
    {
      label: text.problems,
      link: <Link to="/sites/$name/failures" params={params} />,
      icon: <TriangleAlert aria-hidden />,
      path: "/failures",
    },
    {
      label: text.domains,
      link: <Link to="/sites/$name/domains" params={params} />,
      icon: <Globe aria-hidden />,
      path: "/domains",
    },
    {
      label: text.secrets,
      link: <Link to="/sites/$name/secrets" params={params} />,
      icon: <LockKeyhole aria-hidden />,
      path: "/secrets",
    },
    {
      label: text.keys,
      link: <Link to="/sites/$name/keys" params={params} />,
      icon: <KeyRound aria-hidden />,
      path: "/keys",
    },
    {
      label: text.records,
      link: <Link to="/sites/$name/records" params={params} />,
      icon: <Database aria-hidden />,
      path: "/records",
    },
    {
      label: text.settings,
      link: <Link to="/sites/$name/settings" params={params} />,
      icon: <Settings aria-hidden />,
      path: "/settings",
    },
  ];
  return pages.map(({ path, ...page }) => ({
    ...page,
    isHere: pathname === `/sites/${name}${path}`,
  }));
}
