import type { GiftCard, CommerceOverview as Overview } from "@pakshi/staff";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useClock } from "../clock.ts";
import { Button } from "../components/button.tsx";
import { Mark } from "../components/mark.tsx";
import { SearchInput } from "../components/search-box.tsx";
import { Empty } from "../components/states.tsx";
import { isPast } from "../format.ts";
import { formatMoney } from "../money.ts";
import { regionsOf } from "./catalogue.ts";
import { AdjustGiftDialog } from "./gift-adjust-dialog.tsx";
import { IssueGiftDialog } from "./gift-issue-dialog.tsx";
import { StorePage } from "./store-page.tsx";

export function GiftCardsPage() {
  const { t } = useTranslation();
  const [issuing, setIssuing] = useState(false);
  return (
    <StorePage
      section="giftCards"
      download="giftCards"
      action={(overview) =>
        regionsOf(overview).length > 0 && (
          <>
            <Button variant="primary" icon={<Plus aria-hidden />} onClick={() => setIssuing(true)}>
              {t("store.gift.issue")}
            </Button>
            {issuing && <IssueGiftDialog overview={overview} onClose={() => setIssuing(false)} />}
          </>
        )
      }
    >
      {(overview) =>
        regionsOf(overview).length > 0 || overview.giftCards.length > 0 ? (
          <GiftCards overview={overview} />
        ) : (
          <Empty title={t("store.region.none")} help={t("store.gift.needsRegion")} />
        )
      }
    </StorePage>
  );
}

function GiftCards({ overview: { giftCards } }: { overview: Overview }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<string>();
  const words = q.trim().toLowerCase();
  const found = giftCards.filter(({ id }) => id.toLowerCase().includes(words));
  const edited = giftCards.find(({ id }) => id === editing);

  if (!giftCards.length) {
    return <Empty title={t("store.gift.none")} help={t("store.gift.noneHelp")} />;
  }
  return (
    <>
      <div className="mt-4 px-5 lg:px-8">
        <SearchInput label={t("store.gift.search")} value={q} onChange={setQ} />
      </div>
      {found.length === 0 && (
        <Empty title={t("store.emptySearch")} help={t("store.gift.emptySearchHelp")} />
      )}
      <ul className="mt-3 px-2 lg:px-5">
        {found.map((card) => (
          <li key={card.id}>
            <GiftRow card={card} onEdit={() => setEditing(card.id)} />
          </li>
        ))}
      </ul>
      {edited && <AdjustGiftDialog card={edited} onClose={() => setEditing(undefined)} />}
    </>
  );
}

function GiftRow({ card, onEdit }: { card: GiftCard; onEdit: () => void }) {
  const { t } = useTranslation();
  const { locale, timeZone } = useClock();
  const { id, currency, balance, held, available, expiresAt, active } = card;
  const money = (amount: number) => formatMoney(amount, currency, locale);
  const expired = expiresAt !== null && isPast(expiresAt);

  function state() {
    if (!active) return t("store.gift.off");
    if (expired) return t("store.gift.expired");
    if (!balance) return t("store.gift.empty");
    if (expiresAt === null) return t("store.gift.ready");
    return t("store.gift.expires", {
      date: new Date(expiresAt).toLocaleDateString(locale, { dateStyle: "medium", timeZone }),
    });
  }

  return (
    <button
      type="button"
      onClick={onEdit}
      className="hover:bg-mist grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-lg px-3 py-3 text-left transition-colors duration-150 sm:grid-cols-[minmax(0,1fr)_12rem_8rem]"
    >
      <span className="truncate text-base font-medium">{id}</span>
      <span className="text-muted max-sm:order-last max-sm:col-span-2 sm:pt-0.5">
        <Mark tone={active && !expired && balance > 0 ? "good" : "off"}>{state()}</Mark>
      </span>
      <span className="text-right tabular-nums">
        <span className="block text-base font-medium">{money(available)}</span>
        {held > 0 && (
          <span className="text-muted">{t("store.gift.held", { amount: money(held) })}</span>
        )}
      </span>
    </button>
  );
}
