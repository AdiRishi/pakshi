import { Section, TextLink, useUi } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { ask, type Question } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import { usePageNames } from "../shell/menu.tsx";
import { useSite } from "../shell/site.ts";
import { historyWords } from "../shop/orders/history-words.ts";
import { Bill, useAskable } from "./by-hand/ask.tsx";
import { words as byHand } from "./by-hand/words.ts";
import { MembershipLines, PaymentLines } from "./lines.tsx";
import { useMoney } from "./names.ts";
import { words as paymentWords } from "./payment-words.ts";
import { words } from "./words.ts";

interface MoneyAboutProps {
  about: Question<"money.about">["about"];
  /** Whom staff can ask for a payment here. Their address also finds the rest of a long list. */
  person?: { readonly name: string | null; readonly email: string | null };
}

/** What was paid for a record or by a person, what is open and what comes next. Nothing if nothing was. */
export function MoneyAbout(props: MoneyAboutProps) {
  const can = useCan();
  return useSite().payments && can("payments.read") && <Money {...props} />;
}

function Money({ about, person }: MoneyAboutProps) {
  const text = useWords(words);
  const names = usePageNames();
  const textOfHistory = useWords(historyWords);
  const other = "accountId" in about && about.withoutOrders;
  const { language } = useUi();
  const money = useMoney();
  const ofPayment = useWords(paymentWords);
  const { ask: askLabel } = useWords(byHand);
  const currencies = useAskable();
  const [isAsking, setIsAsking] = useState(false);
  const { data } = useQuery(ask("money.about", { about }));
  if (!data) return null;
  const { paid, open, memberships, payments, hasMore } = data;
  const canAsk = person !== undefined && currencies.length > 0;
  const isEmpty = !open.length && !memberships.length && !payments.length;
  if (isEmpty && !canAsk) return null;
  const email = person?.email;
  const amounts = new Intl.ListFormat(language).format(paid.map(money));
  return (
    <Section
      title={other ? textOfHistory.other : names.payments}
      description={paid.length > 0 ? text.paidInAll(amounts) : undefined}
      action={canAsk ? { label: askLabel, onAction: () => setIsAsking(true) } : undefined}
    >
      <div className="grid gap-6">
        {isEmpty && (
          <p className="text-muted-foreground">
            {other ? textOfHistory.noOther : ofPayment.nothingYet}
          </p>
        )}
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
        {hasMore && email && (
          <TextLink link={<Link to="/payments" search={{ q: email }} />}>
            {ofPayment.allPayments}
          </TextLink>
        )}
      </div>
      {isAsking && (
        <Bill
          currencies={currencies}
          {...(person && { buyer: person })}
          onClose={() => setIsAsking(false)}
          onAsked={() => setIsAsking(false)}
        />
      )}
    </Section>
  );
}
