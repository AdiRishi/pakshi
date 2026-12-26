import { LinkList, Mark, Page, useFormat, useUi } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { useWords } from "../i18n/words.ts";
import { isBroken, providersQuery } from "../money/data.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { deliveriesQuery } from "./delivery/data.ts";
import { words as deliveryWords } from "./delivery/words.ts";
import { issuersQuery } from "./invoices/data.ts";
import { useSettingsPages } from "./pages.ts";
import { rolesQuery, teamQuery } from "./team/data.ts";
import { words as teamWords } from "./team/words.ts";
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
  const team = useTeam(has("team"));
  const lines: Record<(typeof pages)[number]["page"], Line> = {
    payments: usePayments(has("payments")),
    invoices: useInvoices(has("invoices")),
    delivery: useDelivery(has("delivery")),
    emails: team.emails,
    team: team.people,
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

/** Names two of them, and counts the others. */
function useFew() {
  const { language } = useUi();
  const { andMore } = useWords(words);
  return (names: readonly string[]) =>
    new Intl.ListFormat(language).format(
      names.length > 3 ? [...names.slice(0, 2), andMore(names.length - 2)] : names,
    );
}

function usePayments(enabled: boolean): Line {
  const { states, works, nobodyCanPay } = useWords(words);
  const { data } = useQuery({ ...providersQuery, enabled });
  return {
    detail: data?.map(({ title, state }) => works(title, states[state])).join(". "),
    end: data?.length && data.every(isBroken) ? <Mark tone="bad">{nobodyCanPay}</Mark> : undefined,
  };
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

function useDelivery(enabled: boolean): Line {
  const { nobodyCanOrder } = useWords(words);
  const { free } = useWords(deliveryWords);
  const { money } = useFormat();
  const [language] = useSite().languages;
  const few = useFew();
  const { data } = useQuery({ ...deliveriesQuery, enabled });
  const priceOf = ([amount, currency]: readonly [number, string]) =>
    amount ? money(amount, currency) : free;
  return {
    detail:
      data &&
      few(data.map(({ name, price }) => `${name[language] ?? ""} ${priceOf(price.$money)}`)),
    end: data?.length === 0 ? <Mark tone="bad">{nobodyCanOrder}</Mark> : undefined,
  };
}

function useTeam(enabled: boolean): Record<"people" | "emails", Line> {
  const { howMany, getEmails, nobodyGets } = useWords(words);
  const few = useFew();
  const { data } = useQuery({ ...teamQuery, enabled });
  if (!data) return { people: {}, emails: {} };
  const reached = data.members.filter((member) => member.getsEmails).map(({ name }) => name);
  return {
    people: { detail: howMany(data.members.length, data.invitations.length) },
    emails: reached.length
      ? { detail: getEmails(few(reached), reached.length) }
      : { end: <Mark tone="waiting">{nobodyGets}</Mark> },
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

function useWebsite(): Line {
  const { language } = useUi();
  const { address, languages } = useSite();
  const languageName = useSiteLanguageName();
  return {
    detail: [
      new URL(address).host,
      new Intl.ListFormat(language).format(languages.map(languageName)),
    ]
      .filter(Boolean)
      .join(", "),
  };
}
