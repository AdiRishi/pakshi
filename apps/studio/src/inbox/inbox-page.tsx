import type { FormSummary, InboxItem } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useNavigate, useParams } from "@tanstack/react-router";
import clsx from "clsx";
import { MailWarning, Search, X } from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import { formsQuery } from "../api.ts";
import { Button } from "../components/button.tsx";
import { controlClass } from "../components/field.tsx";
import { Segments } from "../components/segments.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { displayName, formatDay, formatMoment, formatTime } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { useInbox } from "./inbox-data.ts";
import { summarize } from "./summary.ts";

export function InboxPage() {
  const { t } = useTranslation();
  const { receipt } = useParams({ strict: false });
  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] lg:grid-cols-[23rem_minmax(0,1fr)]">
      <title>{t("inbox.title")}</title>
      <section
        aria-label={t("inbox.list")}
        className={clsx(
          "min-h-0 flex-col border-line lg:flex lg:border-r",
          receipt ? "hidden" : "flex",
        )}
      >
        <Filters />
        <Requests selected={receipt} />
      </section>
      <div className={clsx("min-h-0 overflow-y-auto", !receipt && "hidden lg:block")}>
        {receipt ? (
          <Outlet />
        ) : (
          <p className="text-muted grid h-full place-items-center">{t("inbox.choose")}</p>
        )}
      </div>
    </div>
  );
}

function Filters() {
  const { t } = useTranslation();
  const { search } = useInbox();
  const navigate = useNavigate({ from: "/inbox" });
  const { data: forms = [] } = useQuery(formsQuery);

  return (
    <header className="border-line grid gap-3 border-b p-4 lg:px-5">
      <h1 className="text-xl">{t("inbox.title")}</h1>
      <SearchBox />
      <Segments
        label={t("inbox.status")}
        value={search.status ?? "active"}
        onChange={(status) => {
          navigate({
            to: ".",
            search: (previous) => ({
              ...previous,
              status: status === "active" ? undefined : status,
            }),
          }).catch(reportError);
        }}
        options={[
          { value: "active", label: t("inbox.active") },
          { value: "unread", label: t("inbox.unread") },
          { value: "archived", label: t("inbox.archived") },
          { value: "all", label: t("inbox.all") },
        ]}
      />
      {(forms.length > 1 || search.form) && (
        <select
          aria-label={t("inbox.form")}
          value={search.form ?? ""}
          onChange={(event) => {
            const form = event.target.value || undefined;
            navigate({ to: ".", search: (previous) => ({ ...previous, form }) }).catch(reportError);
          }}
          className={controlClass}
        >
          <option value="">{t("inbox.allForms")}</option>
          {forms.map(({ id }) => (
            <option key={id} value={id}>
              {displayName(id)}
            </option>
          ))}
        </select>
      )}
    </header>
  );
}

function SearchBox() {
  const { t } = useTranslation();
  const { search } = useInbox();
  const navigate = useNavigate({ from: "/inbox" });
  const current = search.q ?? "";
  const [text, setText] = useState(current);
  const [sent, setSent] = useState(current);
  const [seen, setSeen] = useState(current);

  // Follow a search changed elsewhere, such as Back or Clear filters, but never undo typing.
  if (current !== seen) {
    setSeen(current);
    if (current !== sent) {
      setSent(current);
      setText(current);
    }
  }

  useEffect(() => {
    if (text.trim() === current) return;
    const timer = setTimeout(() => {
      const q = text.trim() || undefined;
      setSent(q ?? "");
      navigate({ to: ".", replace: true, search: (previous) => ({ ...previous, q }) }).catch(
        reportError,
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [text, current, navigate]);

  return (
    <div className="relative">
      <Search
        aria-hidden
        className="text-muted pointer-events-none absolute inset-y-0 left-3 my-auto size-4"
      />
      <input
        type="text"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        aria-label={t("inbox.search")}
        placeholder={t("inbox.search")}
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="bg-mist placeholder:text-muted focus:ring-mint-ink h-11 w-full rounded-lg px-9 text-base focus:bg-white focus:ring-2 focus:outline-none focus:ring-inset lg:h-9 lg:text-sm"
      />
      {text && (
        <button
          type="button"
          aria-label={t("inbox.clearSearch")}
          onClick={() => setText("")}
          className="text-muted hover:text-ink absolute inset-y-0 right-0 grid w-9 place-items-center rounded-lg"
        >
          <X aria-hidden className="size-4" />
        </button>
      )}
    </div>
  );
}

function Requests({ selected }: { selected: string | undefined }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const { data: forms = [] } = useQuery(formsQuery);
  const inbox = useInbox();
  const { items } = inbox;

  if (!items) {
    if (!inbox.isError) return <Loading rows={6} />;
    return <LoadFailed error={inbox.error} retry={() => inbox.refetch()} />;
  }
  if (!items.length && !inbox.hasNextPage) return <NoRequests />;

  const days = Map.groupBy(items, (item) => formatDay(item.submittedAt, t, locale));
  return (
    <div
      data-requests
      className={clsx(
        "min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4 transition-opacity",
        inbox.isPlaceholderData && "opacity-60",
      )}
    >
      {Array.from(days, ([day, requests]) => (
        <section key={day}>
          <h2 className="text-muted sticky top-0 z-10 bg-white px-4 pt-4 pb-1.5 text-sm first-letter:uppercase lg:px-5">
            {day}
          </h2>
          <ul className="px-2">
            {requests.map((item) => (
              <li key={item.receipt}>
                <Request
                  item={item}
                  form={forms.find(({ id }) => id === item.form)}
                  selected={item.receipt === selected}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {inbox.hasNextPage && (
        <div className="px-4 pt-3 lg:px-5">
          <Button
            pending={inbox.isFetchingNextPage}
            onClick={() => {
              inbox.fetchNextPage().catch(reportError);
            }}
          >
            {t("inbox.more")}
          </Button>
        </div>
      )}
    </div>
  );
}

function moveFocus(event: KeyboardEvent<HTMLAnchorElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const links = [...(event.currentTarget.closest("[data-requests]")?.querySelectorAll("a") ?? [])];
  links[links.indexOf(event.currentTarget) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
}

interface RequestProps {
  item: InboxItem;
  form: FormSummary | undefined;
  selected: boolean;
}

function Request({ item, form, selected }: RequestProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const { search } = useInbox();
  const { title, rest } = summarize(item, form, locale);
  return (
    <Link
      from="/inbox"
      to="/inbox/$receipt"
      params={{ receipt: item.receipt }}
      search={search}
      onKeyDown={moveFocus}
      aria-current={selected ? "true" : undefined}
      className={clsx(
        "block scroll-my-12 rounded-lg px-2 py-2.5 transition-colors duration-150 lg:px-3",
        selected ? "bg-mint-wash" : "hover:bg-mist",
      )}
    >
      <span className="flex items-baseline gap-2">
        {!item.read && (
          <span className="bg-mint-ink size-2 shrink-0 -translate-y-px rounded-full">
            <span className="sr-only">{t("inbox.newMark")}</span>
          </span>
        )}
        <span className={clsx("min-w-0 flex-1 truncate", !item.read && "font-semibold")}>
          {title}
        </span>
        <time
          dateTime={new Date(item.submittedAt).toISOString()}
          title={formatMoment(item.submittedAt, locale)}
          className="text-muted tabular-nums"
        >
          {formatTime(item.submittedAt, locale)}
        </time>
      </span>
      <span className="text-muted mt-0.5 block truncate">
        {rest.length
          ? rest.map((text, index) => (
              <span key={index} className="mr-3">
                {text}
              </span>
            ))
          : displayName(item.form)}
      </span>
      {(item.notification === "failed" || (search.status === "all" && item.archived)) && (
        <span className="mt-1.5 flex gap-3">
          {item.notification === "failed" && (
            <span className="text-beak-ink flex items-center gap-1.5 font-medium">
              <MailWarning aria-hidden className="size-4" />
              {t("inbox.failedMark")}
            </span>
          )}
          {search.status === "all" && item.archived && (
            <span className="text-muted">{t("inbox.archivedMark")}</span>
          )}
        </span>
      )}
    </Link>
  );
}

function NoRequests() {
  const { t } = useTranslation();
  const { search } = useInbox();
  if (search.q || search.form) {
    return (
      <Empty title={t("inbox.emptySearch")} help={t("inbox.emptySearchHelp")}>
        <Link
          to="/inbox"
          className="text-mint-ink decoration-mint-ink/40 hover:decoration-mint-ink font-medium underline underline-offset-4"
        >
          {t("inbox.clearFilters")}
        </Link>
      </Empty>
    );
  }
  switch (search.status) {
    case "unread":
      return <Empty title={t("inbox.emptyUnread")} help={t("inbox.emptyUnreadHelp")} />;
    case "archived":
      return <Empty title={t("inbox.emptyArchived")} help={t("inbox.emptyArchivedHelp")} />;
    default:
      return <Empty title={t("inbox.emptyActive")} help={t("inbox.emptyActiveHelp")} />;
  }
}
