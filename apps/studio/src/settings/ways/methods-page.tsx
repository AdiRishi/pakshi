import { dayOf } from "@repo/definition/values";
import { Facts, Loaded, Mark, Notice, Section, TextLink, toast, useFormat, useUi } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import type { ReactElement, ReactNode } from "react";

import type { Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { providersQuery } from "../../money/data.ts";
import { useMoney } from "../../money/names.ts";
import { useMayOpen } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { useClock, useSite } from "../../shell/site.ts";
import { useMarketName } from "../../shop/markets.ts";
import { useBackToSettings } from "../back.tsx";
import { tones } from "../connections-page.tsx";
import { deliveriesQuery, marketsQuery, type Market } from "../delivery/data.ts";
import { words as settingsWords } from "../words.ts";
import { methodsQuery, waysQuery, type Method } from "./data.ts";
import { Deposit } from "./deposit.tsx";
import { words } from "./words.ts";

type Provider = Answer<"money.providers">[number];

/** What people can pay with: what each method can do, whether it is set up, and when it last worked. */
export function MethodsPage() {
  const text = useWords(words);
  const { works, states } = useWords(settingsWords);
  const { shop } = useSite();
  const methods = useQuery(methodsQuery);
  const { data: markets } = useQuery({ ...marketsQuery, enabled: shop !== null });
  // Each company has to answer first. What it can do is there before that.
  const providers = useQuery(providersQuery);
  const checkNow = async () => {
    const { data = [] } = await providers.refetch({ throwOnError: true });
    toast.success(data.map(({ title, state }) => works(title, states[state])).join(". "));
  };
  // An older answer isn't one to the question that has just failed.
  const checked = providers.isError ? undefined : providers.data;
  const unchecked = <Mark>{providers.isError ? text.notChecked : text.checking}</Mark>;
  return (
    <Page
      title={text.title}
      facts={text.why}
      back={useBackToSettings()}
      actions={[{ label: text.checkNow, icon: <RefreshCw aria-hidden />, onAction: checkNow }]}
    >
      {providers.isError && <Notice tone="waiting">{text.cannotCheck}</Notice>}
      <Loaded from={methods}>
        {(online) => (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            {online.map((method) => (
              <Online
                key={method.currency}
                method={method}
                markets={markets?.filter((market) => market.currency === method.currency)}
                provider={checked?.find(({ title }) => title === method.provider)}
                unchecked={unchecked}
              />
            ))}
            {shop && <ShopTerms />}
            <ByHand online={online} providers={checked} unchecked={unchecked} />
          </div>
        )}
      </Loaded>
      <div className="text-muted-foreground grid max-w-prose gap-2 text-pretty">
        <p>{text.whoDecides}</p>
        <p>{text.inCode}</p>
      </div>
    </Page>
  );
}

interface OneProps {
  title: string;
  status: ReactNode;
  /** What is in the way, or what else to know about its status. */
  problem?: string | undefined;
  /** Where to change it. Only whoever has the settings sees it. */
  setUp?: { readonly label: string; readonly link: ReactElement };
  facts: readonly (readonly [string, ReactNode])[];
}

function One({ title, status, problem, setUp, facts }: OneProps) {
  const text = useWords(words);
  const canSetUp = useMayOpen()("/settings/connections");
  return (
    <Section title={title} action={canSetUp && setUp ? { ...setUp, about: title } : undefined}>
      <p>{status}</p>
      {problem !== undefined && (
        <p className="text-pretty">
          {problem} {!canSetUp && text.askOwner}
        </p>
      )}
      <Facts items={facts} />
    </Section>
  );
}

interface OnlineProps {
  method: Method;
  markets: readonly Market[] | undefined;
  provider: Provider | undefined;
  /** Stands there until the company has answered. */
  unchecked: ReactNode;
}

function Online({ method, markets, provider, unchecked }: OnlineProps) {
  const text = useWords(words);
  const { states } = useWords(settingsWords);
  const money = useMoney();
  const renewals = useRenewals(method);
  const lastPayment = useLastPayment(method, provider);
  const { currency, provider: company, least, refunds } = method;
  const isUntaken = provider?.untaken.includes(currency) ?? false;
  const problem = () => {
    if (provider?.state === "missing") return text.missing(company, currency);
    if (provider?.state === "refused") return text.refused(company, currency);
    if (isUntaken) return text.untaken(company, currency);
    return provider?.state === "test" ? text.onlyTests : undefined;
  };
  return (
    <One
      title={text.online(currency)}
      status={
        !provider ? (
          unchecked
        ) : isUntaken && provider.state !== "refused" ? (
          <Mark tone="bad">{text.notIn(currency)}</Mark>
        ) : (
          <Mark tone={tones[provider.state]}>{states[provider.state]}</Mark>
        )
      }
      problem={problem()}
      setUp={{
        label: provider?.state === "missing" ? text.setUp : text.connection,
        link: <Link to="/settings/connections" />,
      }}
      facts={[
        [text.collects, company],
        [
          text.markets,
          markets && (markets.length ? <Markets markets={markets} /> : text.sellsNothing(currency)),
        ],
        [text.amounts, text.from(money(least))],
        [text.renewals, renewals],
        [text.refunds, refunds ? text.refundsHere : text.refundsThere(company)],
        [text.lastPayment, lastPayment],
      ]}
    />
  );
}

function Markets({ markets }: { markets: readonly Market[] }) {
  const nameOf = useMarketName();
  const mayOpen = useMayOpen()("/settings/markets");
  return (
    <ul>
      {markets.map((market) => {
        const name = nameOf(market);
        return (
          <li key={market.id}>
            {mayOpen ? (
              <TextLink link={<Link to="/settings/markets/$id" params={{ id: market.id }} />}>
                {name}
              </TextLink>
            ) : (
              name
            )}
          </li>
        );
      })}
    </ul>
  );
}

function useRenewals({ renewals, provider }: Method) {
  const text = useWords(words);
  const { language } = useUi();
  const money = useMoney();
  if (renewals.by === "buyer") return text.byBuyer;
  const nothingDue = !renewals.savesForNothing && text.nothingDue;
  if (renewals.by === "provider")
    return [text.byProvider(provider), nothingDue].filter(Boolean).join(" ");
  const either = new Intl.ListFormat(language, { type: "disjunction" });
  const { methods, most } = renewals;
  return [
    methods.length
      ? text.byPakshiWith(either.format(methods.map((method) => text.allowedWith[method])))
      : text.byPakshi,
    nothingDue,
    most && text.aboveMost(money(most)),
  ]
    .filter(Boolean)
    .join(" ");
}

/** Money that really came says more than keys that work. */
function useLastPayment({ lastPaidAt }: Method, provider: Provider | undefined) {
  const text = useWords(words);
  const { day } = useFormat();
  const { timeZone } = useClock();
  if (lastPaidAt === null) return text.noneYet;
  const on = day(dayOf(lastPaidAt, timeZone));
  if (provider?.state === "test") return text.lastTest(on);
  return provider?.state === "pretend" ? text.lastTrial(on) : on;
}

function ShopTerms() {
  const text = useWords(words);
  const money = useMoney();
  const canSetUp = useMayOpen()("/settings/ways/cash");
  const ways = useQuery(waysQuery);
  const { data: deliveries } = useQuery({ ...deliveriesQuery, enabled: canSetUp });
  return (
    <Loaded from={ways}>
      {({ depositRate, cash: { isOn, fee, most, deliveries: only } }) => {
        const brings = deliveries?.filter(({ collects }) => !collects);
        const takesNone = isOn && brings?.every(({ id }) => only !== null && !only.includes(id));
        return (
          <>
            <Deposit depositRate={depositRate} />
            <One
              title={text.cash}
              status={
                takesNone ? (
                  <Mark tone="bad">{text.noDelivery}</Mark>
                ) : (
                  <Mark tone={isOn ? "good" : "neutral"}>{isOn ? text.on : text.off}</Mark>
                )
              }
              problem={takesNone ? text.noDeliveryWhy : undefined}
              setUp={
                isOn && brings?.length === 0
                  ? { label: text.delivery, link: <Link to="/settings/delivery" /> }
                  : {
                      label: isOn ? text.change : text.setUp,
                      link: <Link to="/settings/ways/cash" />,
                    }
              }
              facts={[
                [text.collects, text.whoDelivers],
                [text.amounts, isOn && (most ? text.upTo(money(most)) : text.anyAmount)],
                [text.fee, isOn && Boolean(fee.$money?.[0]) && money(fee)],
                [text.renewals, text.noRenewals],
                [text.refunds, text.refundsByHand],
              ]}
            />
          </>
        );
      }}
    </Loaded>
  );
}

interface ByHandProps extends Pick<OnlineProps, "unchecked"> {
  online: readonly Method[];
  providers: readonly Provider[] | undefined;
}

/** What staff take themselves. */
function ByHand({ online, providers, unchecked }: ByHandProps) {
  const text = useWords(words);
  const { language } = useUi();
  const list = new Intl.ListFormat(language);
  /** Pakshi starts no payment in these, and staff write money down on one that is there. */
  const waitingFor = ({ state, currencies, untaken }: Provider) =>
    state === "missing" ? currencies : untaken;
  const blocked = (providers ?? []).filter((one) => waitingFor(one).length > 0);
  const waiting = blocked.flatMap(waitingFor);
  const open = online.flatMap(({ currency }) => (waiting.includes(currency) ? [] : [currency]));
  return (
    <One
      title={text.byHand}
      status={
        providers ? (
          <Mark tone={open.length ? "good" : "waiting"}>
            {open.length ? text.inCurrencies(list.format(open)) : text.notYet}
          </Mark>
        ) : (
          unchecked
        )
      }
      problem={
        waiting.length
          ? text.byHandWaits(list.format(waiting), list.format(blocked.map(({ title }) => title)))
          : undefined
      }
      facts={[
        [text.collects, text.yourTeam],
        [text.renewals, text.byTeam],
        [text.refunds, text.refundsByHand],
      ]}
    />
  );
}
