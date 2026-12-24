import { Link, Navigate, Outlet, useLocation, useMatches } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import mark from "../assets/pakshi.svg?inline";
import { Empty } from "../components/states.tsx";
import { siteName } from "../format.ts";
import { useSession } from "../session.ts";
import { AccountMenu } from "./account-menu.tsx";
import { placeAt, placeBelow, useEntries } from "./entries.ts";
import { MoreAreas } from "./more-areas.tsx";
import { Badge, Sidebar, useAreas } from "./navigation.tsx";

/** A phone fits this many areas beside the account with their names still readable. */
const maxTabs = 6;

export function Shell() {
  const { t } = useTranslation();
  const session = useSession();
  const areas = useAreas();
  const tabs = areas.length > maxTabs ? areas.slice(0, maxTabs - 1) : areas;

  return (
    <div className="flex h-dvh flex-col lg:grid lg:grid-cols-[14rem_minmax(0,1fr)]">
      <a
        href="#content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("content")?.focus();
        }}
        className="shadow-pop fixed top-3 left-3 z-50 -translate-y-20 rounded-lg bg-white px-4 py-2 font-medium focus:translate-y-0"
      >
        {t("shell.skip")}
      </a>

      <div className="on-river hidden min-h-0 flex-col p-3 lg:flex">
        <header className="flex items-center gap-2.5 px-1.5 py-2">
          <img src={mark} alt="" className="size-7 rounded-md ring-1 ring-white/15" />
          <span className="truncate font-semibold text-white">{siteName(session.project)}</span>
        </header>
        <Sidebar />
        <div className="mt-auto">
          <AccountMenu placement="sidebar" />
        </div>
      </div>

      <main
        id="content"
        tabIndex={-1}
        className="min-h-0 flex-1 overflow-hidden bg-white outline-none lg:my-2 lg:mr-2 lg:rounded-xl"
      >
        <Opened />
      </main>

      <nav
        aria-label={t("shell.nav")}
        className="on-river grid auto-cols-[minmax(0,auto)] grid-flow-col pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {tabs.map(({ key, label, icon: Icon, first, places }) => (
          <Link
            key={key}
            to={first.address}
            className="text-river-muted relative grid grid-cols-[minmax(0,1fr)] justify-items-center gap-1 px-0.5 py-2 text-xs aria-[current=page]:text-white max-[22.5rem]:text-[0.6875rem]"
          >
            <Icon aria-hidden className="size-5" />
            <span className="max-w-full truncate">{label}</span>
            <span className="absolute top-1 left-[calc(50%+0.5rem)]">
              <Badge places={places} />
            </span>
          </Link>
        ))}
        {tabs.length < areas.length && <MoreAreas areas={areas.slice(tabs.length)} />}
        <AccountMenu placement="tabs" />
      </nav>
    </div>
  );
}

/** Shows a screen only if the site's modules offer it to this member. */
function Opened() {
  const { t } = useTranslation();
  const entries = useEntries();
  const pathname = useLocation({ select: (location) => location.pathname });
  // Only the shell itself matches an address that Studio has no route for.
  const unknown = useMatches({ select: ({ length }) => length === 1 });
  if ((unknown && pathname !== "/") || placeAt(entries, pathname)) return <Outlet />;
  const below = placeBelow(entries, pathname);
  if (below) return <Navigate to={below.address} replace />;
  return (
    <Empty
      title={t(entries.length ? "shell.unavailable" : "shell.noAccess")}
      help={t("shell.noAccessHelp")}
    />
  );
}
