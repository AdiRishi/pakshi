import { Section, useUi } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ask, type Question } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { usePageNames } from "../shell/menu.tsx";
import { useSite } from "../shell/site.ts";
import { MembershipLines, PaymentLines } from "./lines.tsx";
import { useMoney } from "./names.ts";
import { words } from "./words.ts";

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
  const text = useWords(words);
  const names = usePageNames();
  const { language } = useUi();
  const money = useMoney();
  const { data } = useQuery(ask("money.about", { about }));
  if (!data) return null;
  const { paid, open, memberships, payments, hasMore } = data;
  if (!open.length && !memberships.length && !payments.length) return null;
  const amounts = new Intl.ListFormat(language).format(paid.map(money));
  return (
    <Section
      title={names.payments}
      description={paid.length > 0 ? text.paidInAll(amounts) : undefined}
      action={
        hasMore && email
          ? { label: text.all, link: <Link to="/payments" search={{ q: email }} /> }
          : undefined
      }
    >
      <div className="grid gap-6">
        {open.length > 0 && (
          <div className="grid gap-1.5">
            <h3 className="text-muted-foreground font-normal">{text.stillOpen}</h3>
            <PaymentLines label={text.stillOpen} payments={open} />
          </div>
        )}
        {memberships.length > 0 && (
          <div className="grid gap-1.5">
            <h3 className="text-muted-foreground font-normal">{text.comesNext}</h3>
            <MembershipLines label={text.comesNext} memberships={memberships} />
          </div>
        )}
        {payments.length > 0 && <PaymentLines label={names.payments} payments={payments} />}
      </div>
    </Section>
  );
}
