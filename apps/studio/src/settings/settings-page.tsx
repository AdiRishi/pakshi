import { LinkList, Mark, Page, useUi } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { emailStandingQuery } from "../emails/data.ts";
import { useWords } from "../i18n/words.ts";
import { isBroken, providersQuery } from "../money/data.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { useCountryName } from "../shop/countries.ts";
import { couriersQuery } from "../shop/couriers/data.ts";
import { useMarketName } from "../shop/markets.ts";
import { marketsQuery } from "../shop/pricing/data.ts";
import { locationsQuery } from "../shop/stock/items.ts";
import { isFailing, receiversQuery } from "./apps/data.ts";
import { words as appWords } from "./apps/words.ts";
import { toneOfEmails } from "./connections-page.tsx";
import { deliveriesQuery } from "./delivery/data.ts";
import { usePriceText } from "./delivery/use-price-text.ts";
import { issuersQuery } from "./invoices/data.ts";
import { words as marketWords } from "./markets/words.ts";
import { useSettingsPages } from "./pages.ts";
import { useCalculatorIn } from "./tax/calculators.tsx";
import { calculatorsInUse, taxPlacesQuery, taxProvidersQuery } from "./tax/data.ts";
import { useRateText } from "./tax/rate-text.ts";
import { words as taxWords } from "./tax/words.ts";
import { rolesQuery, teamQuery } from "./team/data.ts";
import { words as teamWords } from "./team/words.ts";
import { methodsQuery, waysQuery } from "./ways/data.ts";
import { words as waysWords } from "./ways/words.ts";
import { words } from "./words.ts";

interface Line {
  readonly detail?: string | undefined;
  readonly end?: ReactNode;
}

/** Every line says how it is now, so most questions are answered without opening one. */
export function SettingsPage() {
  const text = useWords(words);
  const pages = useSettingsPages();
  const has = (wanted: string) => pages.some(({ page }) => page === wanted);
  const lines: Record<(typeof pages)[number]["page"], Line> = {
    connections: useConnections(has("connections")),
    languages: useLanguages(),
    invoices: useInvoices(has("invoices")),
    markets: useMarkets(has("markets")),
    delivery: useDelivery(has("delivery")),
    locations: useStockLocations(has("locations")),
    ways: useWays(has("ways")),
    tax: useTax(has("tax")),
    apps: useApps(has("apps")),
    emails: useEmails(has("emails")),
    team: useTeam(has("team")),
    roles: useRoles(has("roles")),
    website: useWebsite(),
    activity: { detail: text.activityWhy },
  };
  return (
    <Page title={text.title}>
      <div className="max-w-3xl">
        <LinkList
          label={text.title}
          rows={pages.map(({ page, label, link }) => ({
            id: page,
            label,
            link: <Link {...link} />,
            ...lines[page],
          }))}
        />
      </div>
    </Page>
  );
}

function useStockLocations(isHere: boolean): Line {
  const few = useFew();
  const { data } = useQuery({ ...locationsQuery, enabled: isHere });
  return { detail: data && few(data.filter(({ active }) => active).map(({ name }) => name)) };
}

function useMarkets(isHere: boolean): Line {
  const { states } = useWords(marketWords);
  const few = useFew();
  const marketName = useMarketName();
  const { data } = useQuery({ ...marketsQuery, enabled: isHere });
  const open = data?.filter(({ isOpen }) => isOpen);
  const unready = open?.find(({ state }) => state !== "selling");
  return {
    detail: open && few(open.map((market) => `${marketName(market)} ${market.currency}`)),
    end: unready && (
      <Mark tone="waiting">
        {marketName(unready)}: {states[unready.state]}
      </Mark>
    ),
  };
}

/** Names two of them, and counts the others. */
function useFew() {
  const { language } = useUi();
  const { andMore } = useWords(words);
  return (names: readonly string[]) =>
    new Intl.ListFormat(language).format(
      names.length > 3 ? [...names.slice(0, 2), andMore(names.length - 2)] : names,
    );
}

function useConnections(enabled: boolean): Line {
  const { pages, states, works, nobodyCanPay, sendsNone, emailStates } = useWords(words);
  const { payments, shop } = useSite();
  const { data: providers = [] } = useQuery({ ...providersQuery, enabled: enabled && payments });
  const { data: emails } = useQuery({ ...emailStandingQuery, enabled });
  const { data: sending } = useQuery({
    ...couriersQuery,
    enabled: enabled && Boolean(shop?.hasCouriers),
  });
  const { data: taxing } = useQuery({ ...taxProvidersQuery, enabled: enabled && shop !== null });
  const noEmails = emails?.from && toneOfEmails(emails) === "bad";
  return {
    detail: [
      ...[...providers, ...(sending?.couriers ?? []), ...(taxing?.providers ?? [])].map(
        ({ title, state }) => works(title, states[state]),
      ),
      ...(emails
        ? [works(pages.emails, emails.from === null ? sendsNone : emailStates[emails.state])]
        : []),
    ].join(". "),
    end:
      providers.length && providers.every(isBroken) ? (
        <Mark tone="bad">{nobodyCanPay}</Mark>
      ) : noEmails ? (
        <Mark tone="bad">{emailStates[emails.state]}</Mark>
      ) : undefined,
  };
}

function useLanguages(): Line {
  const { language } = useUi();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  return { detail: new Intl.ListFormat(language).format(languages.map(languageName)) };
}

function useInvoices(enabled: boolean): Line {
  const { nobodyIssues, whichNumber } = useWords(words);
  const few = useFew();
  const { data } = useQuery({ ...issuersQuery, enabled });
  return {
    detail: data && few(data.issuers.map(({ legalName }) => legalName)),
    end: data?.toConfirm.length ? (
      <Mark tone="waiting">{whichNumber}</Mark>
    ) : data?.issuers.length === 0 ? (
      <Mark tone="waiting">{nobodyIssues}</Mark>
    ) : undefined,
  };
}

function useApps(enabled: boolean): Line {
  const text = useWords(appWords);
  const few = useFew();
  const { data } = useQuery({ ...receiversQuery, enabled });
  const broken = data?.find(isFailing);
  const missing = data?.find(({ hasAddress }) => !hasAddress);
  return {
    detail: data && few(data.map(({ name }) => name)),
    end: broken ? (
      <Mark tone="bad">{text.failing(broken.name)}</Mark>
    ) : missing ? (
      <Mark tone="waiting">{text.noAddressFor(missing.name)}</Mark>
    ) : undefined,
  };
}

function useWays(enabled: boolean): Line {
  const text = useWords(waysWords);
  const few = useFew();
  const { shop } = useSite();
  const { data: methods } = useQuery({ ...methodsQuery, enabled });
  const { data: providers = [] } = useQuery({ ...providersQuery, enabled });
  const { data: ways } = useQuery({ ...waysQuery, enabled: enabled && shop !== null });
  const nobodyIn = providers.flatMap((one) =>
    isBroken(one) ? [...one.currencies, ...one.untaken] : one.untaken,
  );
  const names = [
    ...(methods ?? []).map(({ currency, provider }) => text.with(currency, provider)),
    ...(ways?.cash.isOn ? [text.cash] : []),
  ];
  return {
    detail: names.length ? few(names) : undefined,
    end: nobodyIn.length ? <Mark tone="bad">{text.nobodyIn(few(nobodyIn))}</Mark> : undefined,
  };
}

function useDelivery(enabled: boolean): Line {
  const { nobodyCanOrder } = useWords(words);
  const priceText = usePriceText();
  const [language] = useSite().languages;
  const few = useFew();
  const { data } = useQuery({ ...deliveriesQuery, enabled });
  return {
    detail:
      data &&
      few(data.map(({ name, price }) => `${name[language] ?? ""} ${priceText(price)}`.trim())),
    end: data?.length === 0 ? <Mark tone="bad">{nobodyCanOrder}</Mark> : undefined,
  };
}

function useTax(enabled: boolean): Line {
  const { none, nobodySaid, cannotOrder } = useWords(taxWords);
  const { rate } = useRateText();
  const few = useFew();
  const countryName = useCountryName();
  const calculatorIn = useCalculatorIn(enabled);
  const { data } = useQuery({ ...taxPlacesQuery, enabled });
  const { data: calculators } = useQuery({ ...taxProvidersQuery, enabled });
  const stuck = calculators
    ? calculatorsInUse(calculators).flatMap(({ isStuck, countries }) => (isStuck ? countries : []))
    : [];
  const usual = data?.places.map(({ name, country, kinds }) => ({
    name,
    calculator: calculatorIn(country),
    now: kinds.find(({ kind }) => kind === null)?.now ?? null,
  }));
  return {
    detail:
      usual &&
      (usual.length
        ? few(
            usual.map(({ name, calculator, now }) =>
              calculator ? `${name} ${calculator}` : now ? `${name} ${rate(now)}` : name,
            ),
          )
        : none),
    end: stuck.length ? (
      <Mark tone="bad">{cannotOrder(few(stuck.map(countryName)))}</Mark>
    ) : usual?.some(({ calculator, now }) => !calculator && !now) ? (
      <Mark tone="bad">{nobodySaid}</Mark>
    ) : undefined,
  };
}

function useEmails(enabled: boolean): Line {
  const { data } = useQuery({ ...emailStandingQuery, enabled });
  return { detail: data?.from ?? undefined };
}

function useTeam(enabled: boolean): Line {
  const { howMany, nobodyGets } = useWords(words);
  const { data } = useQuery({ ...teamQuery, enabled });
  if (!data) return {};
  const { members, invitations } = data;
  return {
    detail: howMany(members.length, invitations.length),
    end: members.some(({ getsEmails }) => getsEmails) ? undefined : (
      <Mark tone="waiting">{nobodyGets}</Mark>
    ),
  };
}

function useRoles(enabled: boolean): Line {
  const { lostShort } = useWords(teamWords);
  const few = useFew();
  const { data } = useQuery({ ...rolesQuery, enabled });
  return {
    detail: data && few(data.roles.map(({ label }) => label)),
    end: data?.roles.some(({ lost }) => lost.length) && <Mark tone="waiting">{lostShort}</Mark>,
  };
}

const useWebsite = (): Line => ({ detail: new URL(useSite().address).host });
