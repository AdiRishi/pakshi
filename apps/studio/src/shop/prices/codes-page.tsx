import { useInfiniteQuery } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/button.tsx";
import { Mark, type Tone } from "../../components/mark.tsx";
import { Empty } from "../../components/states.tsx";
import { nameDay } from "../../format/dates.ts";
import { useNow } from "../../format/now.ts";
import { ListPage } from "../../listing/list-page.tsx";
import type { ListView } from "../../listing/view.ts";
import { useMoney } from "../../money/words.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { useClock, useSite, type Site } from "../../shell/site.ts";
import { codesQuery, type Code } from "../data.ts";
import { CodeForm } from "./code-form.tsx";
import { PriceTabs } from "./tabs.tsx";

const route = getRouteApi("/studio/shop/codes");

export function CodesPage() {
  const { shop } = useSite();
  return shop ? <Codes shop={shop} /> : <NotFound />;
}

function Codes({ shop }: { shop: NonNullable<Site["shop"]> }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const view = route.useSearch();
  const query = useInfiniteQuery(codesQuery(view.q ?? ""));
  const [open, setOpen] = useState<Code | "new">();
  const codes = query.data ?? [];
  const onView = (change: Partial<ListView>) => {
    navigate({ to: "/shop/codes", search: { ...view, ...change }, replace: true }).catch(
      reportError,
    );
  };
  return (
    <>
      <ListPage
        title={t("menu.deliveries")}
        actions={
          <Button variant="primary" icon={<Plus aria-hidden />} onClick={() => setOpen("new")}>
            {t("codes.add")}
          </Button>
        }
        intro={<PriceTabs />}
        view={view}
        onView={onView}
        query={query}
        isEmpty={codes.length === 0}
        empty={<Empty title={t("codes.none")} help={t("codes.noneHelp")} />}
      >
        <ul className="divide-line border-line max-w-[52rem] divide-y border-y">
          {codes.map((code) => (
            <li key={code.code}>
              <Row code={code} onOpen={() => setOpen(code)} />
            </li>
          ))}
        </ul>
      </ListPage>
      {open && (
        <CodeForm
          currency={shop.currency}
          {...(open !== "new" && { code: open })}
          onClose={() => setOpen(undefined)}
        />
      )}
    </>
  );
}

const tones = { live: "good", later: "waiting", over: "off", usedUp: "off" } satisfies Record<
  string,
  Tone
>;

function standingOf({ from, until, most, used }: Code, now: number): keyof typeof tones {
  if (until !== null && now >= until) return "over";
  if (most !== null && used >= most) return "usedUp";
  return from !== null && now < from ? "later" : "live";
}

function Row({ code, onOpen }: { code: Code; onOpen: () => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const clock = useClock();
  const standing = standingOf(code, useNow());
  const { takes, least, from, until, most, used } = code;
  const terms = [
    "percent" in takes
      ? t("codes.percentOff", { percent: takes.percent })
      : t("codes.amountOff", { amount: money(takes.amount) }),
    least && t("codes.leastShort", { amount: money(least) }),
    from !== null && standing === "later" && t("codes.fromShort", { day: nameDay(from, clock) }),
    // It ends at midnight, so the last day is the one before.
    until !== null && t("codes.untilShort", { day: nameDay(until - 1, clock) }),
  ].filter(Boolean);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="hover:bg-wash flex w-full items-center gap-4 rounded-lg px-2 py-3.5 text-left -outline-offset-2"
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold wrap-anywhere">{code.code}</span>
        <span className="text-muted block text-pretty">{terms.join(", ")}</span>
      </span>
      <span className="shrink-0 text-right">
        <Mark tone={tones[standing]}>{t(`codes.standing.${standing}`)}</Mark>
        <span className="text-muted block text-sm">
          {most === null
            ? t("codes.used", { count: used })
            : t("codes.usedOf", { count: used, most })}
        </span>
      </span>
      <ChevronRight aria-hidden className="text-control size-4.5 shrink-0" />
    </button>
  );
}
