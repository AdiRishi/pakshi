import { StaffRefusal } from "@repo/staff-client";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { CircleStop } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ask } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { titleIn } from "../fields/describe.ts";
import { linkClass, Reference } from "../fields/show.tsx";
import { nameDay } from "../format/dates.ts";
import { useNow } from "../format/now.ts";
import { Detail, Details } from "../layout/details.tsx";
import { Page, Section } from "../layout/page.tsx";
import { useCan } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useSite } from "../shell/site.ts";
import { OwnAlerts } from "./alerts.tsx";
import type { Membership } from "./data.ts";
import { PaymentLines } from "./lines.tsx";
import { MembershipMark } from "./marks.tsx";
import { StopMembership } from "./stop.tsx";
import { Story } from "./story.tsx";
import { useBuyerName, useMoney, useNames } from "./words.ts";

const route = getRouteApi("/studio/payments/memberships/$id");

export function MembershipPage() {
  const { t } = useTranslation();
  const { id } = route.useParams();
  const { payments } = useSite();
  const query = useQuery({ ...ask("money.membership", { id }), enabled: payments });
  if (!payments) return <NotFound />;
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  if (query.data) return <OneMembership key={id} membership={query.data} />;
  return (
    <Page
      title={t("memberships.title")}
      back={{ to: { to: "/payments/memberships" }, label: t("memberships.title") }}
    >
      {query.error ? (
        <LoadFailed error={query.error} retry={() => query.refetch()} />
      ) : (
        <Loading rows={5} />
      )}
    </Page>
  );
}

function OneMembership({ membership }: { membership: Membership }) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const { title, buyer, amount, every, state, accountId, card, record, replacedBy } = membership;
  const name = useBuyerName()(buyer);
  const { titles, opened } = useNames(record ? [record] : [], membership.opens);
  const can = useCan();
  const [isStopping, setIsStopping] = useState(false);
  const price = t(`memberships.every.${every}`, { amount: money(amount) });
  return (
    <Page
      title={title}
      back={{ to: { to: "/payments/memberships" }, label: t("memberships.title") }}
      note={`${name}, ${price}`}
      width="text"
      actions={
        state !== "over" &&
        can("payments.record") && (
          <Button icon={<CircleStop aria-hidden />} onClick={() => setIsStopping(true)}>
            {t("memberships.stop")}
          </Button>
        )
      }
    >
      <OwnAlerts alerts={membership.alerts} />
      <Details>
        <Detail label={t("payments.state")}>
          <MembershipMark membership={membership} />
        </Detail>
        <Detail label={t("payments.who")}>
          {accountId === null ? (
            <span className="wrap-anywhere">{name}</span>
          ) : (
            <Link to="/people/$id" params={{ id: accountId }} className={linkClass}>
              {name}
            </Link>
          )}
          {buyer.name && buyer.email && (
            <span className="text-muted-foreground block wrap-anywhere">{buyer.email}</span>
          )}
        </Detail>
        <Next membership={membership} />
        {replacedBy && (
          <Detail label={t("memberships.replaced")}>
            <Link to="/payments/memberships/$id" params={{ id: replacedBy }} className={linkClass}>
              {t("memberships.seeIt")}
            </Link>
          </Detail>
        )}
        {state !== "over" && can("payments.record") && (
          <Detail label={t("memberships.card")}>{card ?? t("memberships.noCard")}</Detail>
        )}
        {record && (
          <Detail label={t("memberships.for")}>
            <Reference
              collection={record.collection}
              id={record.id}
              title={titleIn(titles, record.collection, record.id)}
            />
          </Detail>
        )}
        {opened.length > 0 && (
          <Detail label={t("payments.opens")}>
            {new Intl.ListFormat(i18n.language).format(opened)}
          </Detail>
        )}
      </Details>
      <div className="mt-10">
        <Section title={t("memberships.payments")}>
          {membership.payments.length ? (
            <PaymentLines payments={membership.payments} />
          ) : (
            <p className="text-muted-foreground">{t("memberships.noPayments")}</p>
          )}
        </Section>
        <Story story={membership.story} />
      </div>
      {isStopping && (
        <StopMembership membership={membership} onClose={() => setIsStopping(false)} />
      )}
    </Page>
  );
}

/** What Pakshi does by itself from here. */
function Next({ membership }: { membership: Membership }) {
  const { t } = useTranslation();
  const clock = useClock();
  const money = useMoney();
  const now = useNow();
  const { next, state, amount, card } = membership;
  if (!next) return null;
  const isFailing = state === "failing";
  const sentence = {
    charge: isFailing ? "memberships.chargeAgain" : "memberships.charge",
    remind: "memberships.remind",
    end: isFailing ? "memberships.endFailing" : "memberships.end",
    start: "memberships.start",
  } as const;
  return (
    <Detail label={t("memberships.next")}>
      {t(sentence[next.what], {
        when: nameDay(Math.max(next.at, now), clock),
        amount: money(amount),
        card,
      })}
    </Detail>
  );
}
