import { useQuery } from "@tanstack/react-query";
import { Link, Outlet } from "@tanstack/react-router";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";

import { contentQuery, unreadQuery } from "../api.ts";
import mark from "../assets/pakshi.svg?inline";
import { collectionLabel } from "../content/entries.ts";
import { siteName } from "../format.ts";
import { useSession } from "../session.ts";
import { AccountMenu } from "./account-menu.tsx";
import { areasFor } from "./areas.ts";

export function Shell() {
  const { t } = useTranslation();
  const session = useSession();
  const allowed = areasFor(session);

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
        <nav aria-label={t("shell.nav")} className="mt-5 grid gap-0.5 overflow-y-auto p-0.5">
          {allowed.map(({ to, label, icon: Icon }) => (
            <Fragment key={to}>
              <Link
                to={to}
                activeOptions={{ includeSearch: false }}
                className="group text-river-muted aria-[current=page]:not-has-[+ul]:bg-river-hover flex h-9 items-center gap-2.5 rounded-lg px-2.5 transition-colors duration-150 hover:text-white aria-[current=page]:font-medium aria-[current=page]:text-white"
              >
                <Icon aria-hidden className="group-aria-[current=page]:text-mint size-4" />
                <span className="flex-1">{t(`shell.${label}`)}</span>
                {label === "inbox" && <UnreadCount />}
              </Link>
              {label === "content" && <Collections />}
            </Fragment>
          ))}
        </nav>
        <div className="mt-auto">
          <AccountMenu placement="sidebar" />
        </div>
      </div>

      <main
        id="content"
        tabIndex={-1}
        className="min-h-0 flex-1 overflow-hidden bg-white outline-none lg:my-2 lg:mr-2 lg:rounded-xl"
      >
        <Outlet />
      </main>

      <nav
        aria-label={t("shell.nav")}
        className="on-river grid auto-cols-auto grid-flow-col pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {allowed.map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className="text-river-muted relative grid justify-items-center gap-1 px-0.5 py-2 text-xs aria-[current=page]:text-white max-[22.5rem]:text-[0.6875rem]"
          >
            <Icon aria-hidden className="size-5" />
            {t(`shell.${label}`)}
            {label === "inbox" && (
              <span className="absolute top-1 left-[calc(50%+0.5rem)]">
                <UnreadCount />
              </span>
            )}
          </Link>
        ))}
        <AccountMenu placement="tabs" />
      </nav>
    </div>
  );
}

function Collections() {
  const { t } = useTranslation();
  const { data: config } = useQuery(contentQuery);
  if (!config) return null;
  return (
    <ul aria-label={t("content.collections")} className="mb-1.5 grid gap-0.5">
      {Object.keys(config.collections).map((collection) => (
        <li key={collection}>
          <Link
            to="/content/$collection"
            params={{ collection }}
            activeOptions={{ includeSearch: false }}
            className="text-river-muted aria-[current=page]:bg-river-hover flex min-h-8 items-center rounded-lg py-1 pr-2.5 pl-9 transition-colors duration-150 hover:text-white aria-[current=page]:font-medium aria-[current=page]:text-white"
          >
            <span className="truncate">{collectionLabel(config, collection)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function UnreadCount() {
  const { t } = useTranslation();
  const { data: count } = useQuery(unreadQuery);
  if (!count) return null;
  return (
    <span className="bg-mint text-river grid h-4.5 min-w-4.5 place-items-center rounded-full px-1.5 text-xs leading-none font-semibold tabular-nums">
      <span aria-hidden>{count > 99 ? "99+" : count}</span>
      <span className="sr-only">{t("shell.unread", { count })}</span>
    </span>
  );
}
