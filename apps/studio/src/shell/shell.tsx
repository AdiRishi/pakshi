import { useQuery } from "@tanstack/react-query";
import { Link, Outlet } from "@tanstack/react-router";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";

import { activitySections } from "../activity/sections.ts";
import { contentQuery, recordCollectionsQuery, unreadQuery } from "../api.ts";
import mark from "../assets/pakshi.svg?inline";
import { collectionLabel, fieldLabel } from "../content/entries.ts";
import { siteName } from "../format.ts";
import { useSession } from "../session.ts";
import { storeSections } from "../store/sections.ts";
import { AccountMenu } from "./account-menu.tsx";
import { areasFor } from "./areas.ts";
import { MoreAreas } from "./more-areas.tsx";
import { RecordsLabel } from "./records-label.tsx";

/** A phone fits this many areas beside the account with their names still readable. */
const maxTabs = 6;

export function Shell() {
  const { t } = useTranslation();
  const session = useSession();
  const allowed = areasFor(session);
  const tabs = allowed.length > maxTabs ? allowed.slice(0, maxTabs - 1) : allowed;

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
                <span className="min-w-0 flex-1 truncate">
                  {label === "records" ? <RecordsLabel /> : t(`shell.${label}`)}
                </span>
                {label === "inbox" && <UnreadCount />}
              </Link>
              {label === "records" && <RecordCollections />}
              {label === "store" && <StoreSections />}
              {label === "content" && <Collections />}
              {label === "activity" && <ActivitySections />}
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
        className="on-river grid auto-cols-[minmax(0,auto)] grid-flow-col pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {tabs.map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className="text-river-muted relative grid grid-cols-[minmax(0,1fr)] justify-items-center gap-1 px-0.5 py-2 text-xs aria-[current=page]:text-white max-[22.5rem]:text-[0.6875rem]"
          >
            <Icon aria-hidden className="size-5" />
            <span className="max-w-full truncate">
              {label === "records" ? <RecordsLabel /> : t(`shell.${label}`)}
            </span>
            {label === "inbox" && (
              <span className="absolute top-1 left-[calc(50%+0.5rem)]">
                <UnreadCount />
              </span>
            )}
          </Link>
        ))}
        {tabs.length < allowed.length && <MoreAreas areas={allowed.slice(tabs.length)} />}
        <AccountMenu placement="tabs" />
      </nav>
    </div>
  );
}

const collectionClass =
  "text-river-muted aria-[current=page]:bg-river-hover flex min-h-8 items-center rounded-lg py-1 pr-2.5 pl-9 transition-colors duration-150 hover:text-white aria-[current=page]:font-medium aria-[current=page]:text-white";

function StoreSections() {
  const { t } = useTranslation();
  return (
    <ul aria-label={t("shell.store")} className="mb-1.5 grid gap-0.5">
      {storeSections.map(({ to, label }) => (
        <li key={to}>
          <Link to={to} className={collectionClass}>
            <span className="truncate">{t(`store.sections.${label}`)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function ActivitySections() {
  const { t } = useTranslation();
  const sections = activitySections(useSession());
  if (sections.length < 2) return null;
  return (
    <ul aria-label={t("shell.activity")} className="mb-1.5 grid gap-0.5">
      {sections.map(({ to, label }) => (
        <li key={to}>
          <Link to={to} activeOptions={{ includeSearch: false }} className={collectionClass}>
            <span className="truncate">{t(`activity.sections.${label}`)}</span>
          </Link>
        </li>
      ))}
    </ul>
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
            className={collectionClass}
          >
            <span className="truncate">{collectionLabel(config, collection)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function RecordCollections() {
  const { t } = useTranslation();
  const { data: collections = [] } = useQuery(recordCollectionsQuery);
  if (collections.length < 2) return null;
  return (
    <ul aria-label={t("shell.records")} className="mb-1.5 grid gap-0.5">
      {collections.map((collection) => (
        <li key={collection.name}>
          <Link
            to="/records/$collection"
            params={{ collection: collection.name }}
            activeOptions={{ includeSearch: false }}
            className={collectionClass}
          >
            <span className="truncate">{fieldLabel(collection.name, collection)}</span>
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
