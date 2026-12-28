import { dayOf } from "@repo/definition/values";
import { StaffRefusal } from "@repo/staff-client";
import {
  Facts,
  Figure,
  Figures,
  Loaded,
  NextStep,
  Button,
  Section,
  TextLink,
  toast,
  useFormat,
  type Action,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";

import { api, ask } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useClock } from "../shell/site.ts";
import { OwnAlerts } from "./alerts.tsx";
import { refreshShopAndMoney, type Payout } from "./data.ts";
import { MoneyRows, ProviderReference } from "./evidence.tsx";
import { PayoutMark } from "./marks.tsx";
import { useBuyerName, useMoney } from "./names.ts";
import { words } from "./payment-words.ts";
import { words as ofMoney } from "./words.ts";

function useBack() {
  const { payouts } = useWords(ofMoney);
  return { label: payouts.title, link: <Link to="/payments/payouts" /> };
}

export function PayoutPage() {
  const back = useBack();
  const { id } = getRouteApi("/studio/payments/payouts/$id").useParams();
  const query = useQuery(ask("money.payout", { id }));
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  if (query.data) return <OnePayout payout={query.data} />;
  return (
    <Page title={back.label} back={back}>
      <Loaded from={query}>{() => null}</Loaded>
    </Page>
  );
}

function useCheck({ id }: Payout) {
  const text = useWords(words);
  const client = useQueryClient();
  return (found: boolean, label: string): Action => ({
    label,
    onAction: async () => {
      await api.call("money.check_payout", { payout: id, found });
      await refreshShopAndMoney(client);
      toast.success(found ? text.foundDone : text.notFoundDone);
    },
  });
}

function OnePayout({ payout }: { payout: Payout }) {
  const { reference, provider, at, state, received, fees, payments, alerts } = payout;
  const text = useWords(words);
  const { payouts: ofPayouts } = useWords(ofMoney);
  const { day, number } = useFormat();
  const { timeZone } = useClock();
  const money = useMoney();
  const check = useCheck(payout);
  const canCheck = useCan()("payments.record");
  const amount = money(received);
  return (
    <Page
      title={text.payoutTitle(day(dayOf(at, timeZone)))}
      back={useBack()}
      state={<PayoutMark state={state} />}
      facts={`${amount}, ${provider}`}
      actions={canCheck && state === "missing" ? [check(true, text.foundAfterAll)] : []}
      more={canCheck && state === "arrived" ? [[check(false, text.notThereAfterAll)]] : []}
      aside={
        <Section title={text.provider}>
          <PayoutFacts payout={payout} />
        </Section>
      }
    >
      <OwnAlerts alerts={alerts} />
      {canCheck && state === "reported" && (
        <NextStep title={text.check} action={check(true, text.found)}>
          <p>{text.checkWhy(amount, reference)}</p>
          <div className="mt-2">
            <Button {...check(false, text.notFound)} />
          </div>
        </NextStep>
      )}
      <Figures>
        <Figure label={ofPayouts.arrived} value={amount} />
        <Figure label={text.fees} value={money(fees)} />
        <Figure label={ofPayouts.payments} value={number(payments)} />
      </Figures>
      <Items payout={payout} />
    </Page>
  );
}

function PayoutFacts({ payout }: { payout: Payout }) {
  const { reference, provider, at, failedAt, checkedBy, checkedAt } = payout;
  const text = useWords(words);
  const { day, momentInside } = useFormat();
  const { timeZone } = useClock();
  const dayAt = (time: number) => day(dayOf(time, timeZone));
  return (
    <Facts
      items={[
        [text.reference, <ProviderReference key="at" provider={provider} reference={reference} />],
        [text.paidOutOn, dayAt(at)],
        [text.sentBackOn, failedAt !== null && dayAt(failedAt)],
        [
          text.checkedBy,
          checkedAt !== null && text.checkedOn(checkedBy ?? "", momentInside(checkedAt)),
        ],
      ]}
    />
  );
}

/** Its payments and refunds, each with its own page if the books know it. */
function Items({ payout: { items, count } }: { payout: Payout }) {
  const text = useWords(words);
  const { number } = useFormat();
  const money = useMoney();
  const nameOf = useBuyerName();
  return (
    <Section
      title={text.items}
      description={
        items.length < count ? text.onlyFirst(number(items.length), number(count)) : undefined
      }
    >
      <MoneyRows
        label={text.items}
        rows={items.map(({ id, kind, title, payment, buyer, amount, fee }) => ({
          id,
          title:
            payment === null ? (
              title
            ) : (
              <TextLink link={<Link to="/payments/$id" params={{ id: payment }} />}>
                {title}
              </TextLink>
            ),
          amount: money(amount),
          details: [
            payment === null ? text.item.other : text.item[kind],
            buyer && nameOf(buyer),
            fee.$money[0] !== 0 && text.fee(money(fee)),
          ],
        }))}
      />
    </Section>
  );
}
