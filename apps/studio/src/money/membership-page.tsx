import { StaffRefusal } from "@repo/staff-client";
import {
  Facts,
  Figure,
  Figures,
  LinkList,
  Loaded,
  NextStep,
  Notice,
  Section,
  TextLink,
  toast,
  useFormat,
  useUi,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { CircleStop } from "lucide-react";
import { useState } from "react";

import { useHistoryOf } from "../activity/use-history.tsx";
import { ask } from "../api.ts";
import { Reference } from "../fields/show.tsx";
import { nameDay } from "../format/dates.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { backToList } from "../lists/way.ts";
import { useCan } from "../shell/me.ts";
import { usePageNames } from "../shell/menu.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useClock, useSite } from "../shell/site.ts";
import { OwnAlerts } from "./alerts.tsx";
import { Buyer } from "./buyer.tsx";
import type { Membership } from "./data.ts";
import { MembershipMark, PaymentMark } from "./marks.tsx";
import { MayBePaid } from "./may-be-paid.tsx";
import { words as ofMemberships } from "./membership-words.ts";
import { useBuyerName, useMoney, useNames } from "./names.ts";
import { usePausing } from "./pausing/use-pausing.tsx";
import { StopMembership } from "./stop.tsx";
import { Story } from "./story.tsx";
import { words } from "./words.ts";

/** Leads back to the list as somebody left it. */
function useBack() {
  const { memberships } = useWords(words);
  return {
    label: memberships,
    link: <Link to="/payments/memberships" {...backToList("money.memberships")} />,
  };
}

export function MembershipPage() {
  const { memberships } = useWords(words);
  const back = useBack();
  const { id } = getRouteApi("/studio/payments/memberships/$id").useParams();
  const { payments } = useSite();
  const query = useQuery({ ...ask("money.membership", { id }), enabled: payments });
  if (!payments) return <NotFound />;
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  if (query.data) return <OneMembership key={id} membership={query.data} />;
  return (
    <Page title={memberships} back={back}>
      <Loaded from={query}>{() => null}</Loaded>
    </Page>
  );
}

function OneMembership({ membership }: { membership: Membership }) {
  const { id, title, buyer, amount, every, state, record, parts, replacedBy, card } = membership;
  const names = usePageNames();
  const text = useWords(words);
  const own = useWords(ofMemberships);
  const { language } = useUi();
  const days = useDays();
  const money = useMoney();
  const name = useBuyerName()(buyer);
  const back = useBack();
  const { titles, opened } = useNames(record ? [record] : [], membership.opens);
  const canStop = useCan()("payments.record") && state !== "over";
  const [isStopping, setIsStopping] = useState(false);
  const pausing = usePausing(membership);
  const history = useHistoryOf({ kind: "subscription", collection: null, id, name: title });
  const { consent, provider, renewal } = membership;
  return (
    <Page
      title={title}
      back={back}
      state={<MembershipMark membership={membership} />}
      facts={`${name}, ${text.every[every](money(amount))}`}
      actions={
        canStop
          ? [
              {
                label: state === "stopped" ? text.stopNow : text.stop,
                icon: <CircleStop aria-hidden />,
                onAction: () => setIsStopping(true),
              },
            ]
          : []
      }
      more={[pausing.actions, history]}
      aside={
        <>
          <Section title={own.buyer}>
            <Buyer {...membership} />
          </Section>
          <Section title={own.agreement}>
            <Facts
              items={[
                [own.renews, state !== "over" && own.renewal[renewal](provider ?? "Pakshi")],
                [own.paysWith, card],
                [
                  own.allowed,
                  consent && own.allowedUpTo(money(consent.most), days.format(consent.at)),
                ],
                [text.parts, parts && text.partsOf(parts.paid, parts.of)],
                [
                  text.replaced,
                  replacedBy !== null && (
                    <TextLink
                      link={<Link to="/payments/memberships/$id" params={{ id: replacedBy }} />}
                    >
                      {text.seeIt}
                    </TextLink>
                  ),
                ],
                [
                  text.for,
                  record && (
                    <Reference collection={record.collection} id={record.id} titles={titles} />
                  ),
                ],
                [text.opens, opened.length > 0 && new Intl.ListFormat(language).format(opened)],
              ]}
            />
          </Section>
        </>
      }
    >
      <OwnAlerts alerts={membership.alerts.filter(({ payment }) => payment === null)} />
      {membership.alerts.map(
        ({ about, words: says, payment }) =>
          payment !== null && (
            <Notice
              key={about}
              tone="waiting"
              actions={[
                {
                  label: own.seePayment,
                  link: <Link to="/payments/$id" params={{ id: payment }} />,
                },
              ]}
            >
              <span className="wrap-anywhere">{says}</span>
            </Notice>
          ),
      )}
      <Next membership={membership} />
      <Glance membership={membership} />
      <Section title={names.payments}>
        {membership.payments.length ? (
          <Periods label={names.payments} payments={membership.payments} />
        ) : (
          <p className="text-muted-foreground">{text.noPayments}</p>
        )}
      </Section>
      <Story story={membership.story} about={{ kind: "subscription", collection: null, id }} />
      {pausing.dialog}
      {isStopping && (
        <StopMembership membership={membership} onClose={() => setIsStopping(false)} />
      )}
    </Page>
  );
}

/** Writes a day without its weekday, on the clock of the site. */
function useDays() {
  const { locale, timeZone } = useClock();
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone });
}

/** What happens from here, and whose turn it is. */
function Next({ membership }: { membership: Membership }) {
  const { next, state, amount, card, provider, paidUntil, payments } = membership;
  const own = useWords(ofMemberships);
  const clock = useClock();
  const money = useMoney();
  const now = useNow();
  const { texts } = useUi();
  if (!next) return null;
  if (next.what === "find_out") {
    const open = payments.find(({ mayBePaid }) => mayBePaid);
    return <MayBePaid payment={open?.id ?? null} />;
  }
  const { title, text } = own.next[next.what];
  const known = {
    amount: money(amount),
    provider: provider ?? "Pakshi",
    card: card ?? "",
    when: nameDay(Math.max(next.at ?? paidUntil, now), clock),
    paidUntil: nameDay(paidUntil, clock),
    isFailing: state === "failing",
    isOver: state === "over",
  };
  const link = payments.find((payment) => payment.link !== null)?.link;
  return (
    <NextStep
      title={title(known)}
      action={
        link
          ? {
              label: own.copyLink,
              onAction: async () => {
                await navigator.clipboard.writeText(link);
                toast.success(texts.copied);
              },
            }
          : undefined
      }
    >
      {text(known)}
    </NextStep>
  );
}

/** The two dates that people mix up: how long it is paid, and how long it is open. */
function Glance({ membership }: { membership: Membership }) {
  const { paidUntil, access, state } = membership;
  const own = useWords(ofMemberships);
  const days = useDays();
  const day = (at: number) => days.format(at);
  const says = own.accessOf;
  return (
    <Figures>
      {state !== "paid_up" && <Figure label={own.paidUntil} value={day(paidUntil)} />}
      {access && access.state === "open" && (
        <Figure label={own.access} value={access.until === null ? says.open : day(access.until)}>
          {access.until !== null && (
            <p className="text-muted-foreground">
              {access.unlessPaid ? says.unlessPaid : says.thenCloses}
            </p>
          )}
        </Figure>
      )}
      {access && access.state !== "open" && (
        <Figure label={own.access} value={access.state === "not_yet" ? says.notYet : says.closed}>
          {access.until !== null && (
            <p className="text-muted-foreground">
              {(access.state === "closed" ? says.since : says.opens)(day(access.until))}
            </p>
          )}
        </Figure>
      )}
    </Figures>
  );
}

/** Its payments, each with the time that it pays for. */
function Periods({ label, payments }: { label: string; payments: Membership["payments"] }) {
  const money = useMoney();
  const { moment } = useFormat();
  const days = useDays();
  return (
    <LinkList
      label={label}
      rows={payments.map((payment) => ({
        id: payment.id,
        label: payment.period
          ? days.formatRange(payment.period.from, payment.period.until)
          : payment.title,
        link: <Link to="/payments/$id" params={{ id: payment.id }} />,
        detail: (
          <span className="flex flex-wrap gap-x-3">
            <PaymentMark payment={payment} />
            {moment(payment.at)}
          </span>
        ),
        end: money(payment.amount),
      }))}
    />
  );
}
