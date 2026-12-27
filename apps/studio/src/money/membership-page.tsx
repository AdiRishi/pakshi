import { StaffRefusal } from "@repo/staff-client";
import { Facts, Loaded, Section, TextLink, useUi } from "@repo/ui";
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
import { wayOf } from "../lists/way.ts";
import { useCan } from "../shell/me.ts";
import { usePageNames } from "../shell/menu.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useClock, useSite } from "../shell/site.ts";
import { OwnAlerts } from "./alerts.tsx";
import { Buyer } from "./buyer.tsx";
import type { Membership } from "./data.ts";
import { PaymentLines } from "./lines.tsx";
import { MembershipMark } from "./marks.tsx";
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
    link: <Link to="/payments/memberships" search={wayOf("money.memberships")?.address ?? {}} />,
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
  const { id, title, buyer, amount, every, state, card, record, parts, replacedBy } = membership;
  const names = usePageNames();
  const text = useWords(words);
  const { language } = useUi();
  const money = useMoney();
  const name = useBuyerName()(buyer);
  const back = useBack();
  const next = useNext(membership);
  const { titles, opened } = useNames(record ? [record] : [], membership.opens);
  const canStop = useCan()("payments.record") && state !== "over";
  const [isStopping, setIsStopping] = useState(false);
  const pausing = usePausing(membership);
  const history = useHistoryOf({ kind: "subscription", collection: null, id, name: title });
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
        <Section title={text.details}>
          <Facts
            items={[
              [text.who, <Buyer key="buyer" {...membership} />],
              [text.comesNext, next],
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
              [text.card, canStop && state !== "held" && (card ?? text.noCard)],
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
      }
    >
      <OwnAlerts alerts={membership.alerts} />
      <Section title={names.payments}>
        {membership.payments.length ? (
          <PaymentLines label={names.payments} payments={membership.payments} />
        ) : (
          <p className="text-muted-foreground">{text.noPayments}</p>
        )}
      </Section>
      <Story
        story={membership.story}
        about={{ kind: "subscription", collection: null, id: membership.id }}
      />
      {pausing.dialog}
      {isStopping && (
        <StopMembership membership={membership} onClose={() => setIsStopping(false)} />
      )}
    </Page>
  );
}

/** What Pakshi does by itself from here. */
function useNext({ next, state, amount, card }: Membership) {
  const text = useWords(words);
  const clock = useClock();
  const money = useMoney();
  const now = useNow();
  if (!next) return null;
  const isFailing = state === "failing";
  const says = {
    go_on: text.next.go_on,
    warn: text.next.warn,
    charge: isFailing ? text.next.chargeAgain : text.next.charge,
    remind: text.next.remind,
    end: isFailing ? text.next.endFailing : text.next.end,
    start: text.next.start,
  }[next.what];
  return says(nameDay(Math.max(next.at, now), clock), money(amount), card ?? "");
}
