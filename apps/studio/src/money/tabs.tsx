import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

const tabClass =
  "text-muted hover:text-ink aria-[current=page]:text-ink aria-[current=page]:border-accent -mb-px flex min-h-11 shrink-0 items-center border-b-2 border-transparent font-medium whitespace-nowrap lg:min-h-9";

/** The three lists about money. */
export function MoneyTabs() {
  const { t } = useTranslation();
  return (
    <nav
      aria-label={t("payments.title")}
      className="border-line mb-5 flex [scrollbar-width:none] gap-6 overflow-x-auto border-b"
    >
      <Link
        to="/payments"
        activeOptions={{ exact: true, includeSearch: false }}
        className={tabClass}
      >
        {t("payments.title")}
      </Link>
      <Link
        to="/payments/memberships"
        activeOptions={{ includeSearch: false }}
        className={tabClass}
      >
        {t("memberships.title")}
      </Link>
      <Link to="/payments/getting-paid" className={tabClass}>
        {t("gettingPaid.title")}
      </Link>
    </nav>
  );
}
