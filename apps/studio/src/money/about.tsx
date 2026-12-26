import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ask, type Question } from "../api.ts";
import { Section } from "../layout/page.tsx";
import { useSite } from "../shell/site.ts";
import { MembershipLines, PaymentLines } from "./lines.tsx";
import { useMoney } from "./words.ts";

/** Whether `MoneyAbout` has something to show. */
export function useHasMoney(about: Question<"money.about">["about"]) {
  const { payments: isSeen } = useSite();
  const { data } = useQuery({ ...ask("money.about", { about }), enabled: isSeen });
  return (
    data !== undefined && data.open.length + data.memberships.length + data.payments.length > 0
  );
}

interface MoneyAboutProps {
  about: Question<"money.about">["about"];
  /** Finds the rest of a long list. */
  email?: string;
}

/** What was paid for a record or by a person, what is open and what comes next. Nothing if nothing was. */
export function MoneyAbout(props: MoneyAboutProps) {
  return useSite().payments && <Money {...props} />;
}

function Money({ about, email }: MoneyAboutProps) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const { data } = useQuery(ask("money.about", { about }));
  if (!data) return null;
  const { paid, open, memberships, payments, hasMore } = data;
  if (!open.length && !memberships.length && !payments.length) return null;
  const amounts = new Intl.ListFormat(i18n.language).format(paid.map(money));
  return (
    <Section
      title={t("payments.about")}
      help={paid.length > 0 && t("payments.aboutPaid", { amounts })}
      actions={
        hasMore &&
        email && (
          <Link to="/payments" search={{ q: email }} className="underline underline-offset-4">
            {t("listing.showAll")}
          </Link>
        )
      }
    >
      <div className="grid gap-6">
        {open.length > 0 && (
          <div>
            <h3 className="text-muted-foreground mb-1.5 font-normal">{t("payments.aboutOpen")}</h3>
            <PaymentLines payments={open} />
          </div>
        )}
        {memberships.length > 0 && (
          <div>
            <h3 className="text-muted-foreground mb-1.5 font-normal">{t("payments.aboutNext")}</h3>
            <MembershipLines memberships={memberships} />
          </div>
        )}
        {payments.length > 0 && <PaymentLines payments={payments} />}
      </div>
    </Section>
  );
}
