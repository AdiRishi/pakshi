import {
  CopyText,
  Loaded,
  Mark,
  Page,
  Section,
  TextLink,
  toast,
  useFormat,
  useUi,
  type Tone,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { api, type Answer } from "../api.ts";
import { emailsQuery, emailStandingQuery } from "../emails/data.ts";
import { words as emailWords } from "../emails/words.ts";
import { useWords } from "../i18n/words.ts";
import { isBroken, providersQuery } from "../money/data.ts";
import { useSite } from "../shell/site.ts";
import { useCountryName } from "../shop/countries.ts";
import { couriersQuery, type Courier } from "../shop/couriers/data.ts";
import { useBackToSettings } from "./back.tsx";
import { calculatorsInUse, taxProvidersQuery } from "./tax/data.ts";
import { words } from "./words.ts";

type Provider = Answer<"money.providers">[number];

/** What the site needs from outside, whether it works, and what somebody can do if it doesn't. */
export function ConnectionsPage() {
  const text = useWords(words);
  const { payments, shop } = useSite();
  return (
    <Page title={text.pages.connections} back={useBackToSettings()}>
      <div className="grid max-w-2xl gap-4">
        {payments && <Payments />}
        {shop?.hasCouriers && <Couriers />}
        {shop && <TaxCalculators />}
        <Emails />
      </div>
    </Page>
  );
}

function Payments() {
  const { texts } = useUi();
  const query = useQuery(providersQuery);
  return (
    <Loaded from={query}>
      {(providers) =>
        providers.map((provider) => (
          <Section
            key={provider.title}
            title={provider.title}
            action={
              isBroken(provider) || provider.state === "unclear"
                ? {
                    label: texts.tryAgain,
                    onAction: async () => {
                      await query.refetch({ throwOnError: true });
                    },
                  }
                : undefined
            }
          >
            <OneProvider provider={provider} />
          </Section>
        ))
      }
    </Loaded>
  );
}

function Emails() {
  const text = useWords(words);
  const { history } = useWords(emailWords);
  const { momentInside } = useFormat();
  const [language] = useSite().languages;
  const client = useQueryClient();
  // One that they have just sent themselves takes a few seconds.
  const query = useQuery({ ...emailStandingQuery, refetchInterval: 5000 });
  const { data: { from, state } = {} } = query;
  // Only one that goes out shows that they do.
  const canTry = Boolean(from) && state !== "missing" && state !== "pretend";
  const tryOne = async () => {
    const [first] = await client.query(emailsQuery);
    if (!first) return;
    await api.call("email.send_to_myself", { id: first.id, language });
    toast.success(text.isTried);
    await client.invalidateQueries({ queryKey: emailStandingQuery.queryKey });
  };
  return (
    <Section
      title={text.pages.emails}
      action={canTry ? { label: text.tryEmail, onAction: tryOne } : undefined}
    >
      <Loaded from={query}>
        {(standing) => {
          const { state: now, from: address, lastSentAt, why } = standing;
          return address === null ? (
            <>
              <p>
                <Mark tone="neutral">{text.sendsNone}</Mark>
              </p>
              <p className="text-pretty">{text.sendsNoneWhy}</p>
            </>
          ) : (
            <>
              <p>
                <Mark tone={toneOfEmails(standing)}>{text.emailStates[now]}</Mark>
              </p>
              <p className="text-pretty">{why ?? text.sends[now](address)}</p>
              {lastSentAt !== null && now !== "pretend" && (
                <p className="text-muted-foreground">{text.lastSent(momentInside(lastSentAt))}</p>
              )}
              {(now === "uncertain" || now === "refused" || now === "unverified") && (
                <p>
                  <TextLink link={<Link to="/emails/history" />}>{history}</TextLink>
                </p>
              )}
            </>
          );
        }}
      </Loaded>
    </Section>
  );
}

export const tones: Record<Provider["state"], Tone> = {
  ready: "good",
  test: "waiting",
  missing: "bad",
  refused: "bad",
  unclear: "waiting",
  pretend: "neutral",
};

const emailTones: Record<Answer<"email.standing">["state"], Tone> = {
  ready: "good",
  unverified: "bad",
  refused: "bad",
  uncertain: "waiting",
  unused: "waiting",
  missing: "bad",
  pretend: "neutral",
};

/** One reader who didn't get theirs says nothing about the others. */
export const toneOfEmails = ({ state, why }: Answer<"email.standing">) =>
  state === "refused" && why === null ? "waiting" : emailTones[state];

function OneProvider({ provider }: { provider: Provider }) {
  const text = useWords(words);
  const { language } = useUi();
  const { title, state, missing, said, noticesTo } = provider;
  const list = new Intl.ListFormat(language);
  return (
    <>
      <p>
        <Mark tone={tones[state]}>{text.states[state]}</Mark>
      </p>
      {provider.currencies.length > 0 && (
        <p className="text-pretty">{text[state](list.format(provider.currencies), title)}</p>
      )}
      {provider.untaken.length > 0 && (
        <p className="text-pretty">{text.untaken(list.format(provider.untaken), title)}</p>
      )}
      <Missing keys={missing} notices={text.notices(title)} noticesTo={noticesTo} />
      {said && <p className="text-muted-foreground wrap-anywhere">{text.said(said)}</p>}
    </>
  );
}

interface MissingProps {
  keys: Provider["missing"];
  /** Says who needs `noticesTo`, and for what. */
  notices?: string;
  noticesTo?: string | null;
}

/** What the owner still has to give to whoever looks after the site. */
function Missing({ keys, notices, noticesTo }: MissingProps) {
  const text = useWords(words);
  if (!keys.length) return null;
  return (
    <>
      <ol className="border-border divide-border divide-y border-y">
        {keys.map(({ name, help }) => (
          <li key={name} data-line className="py-3">
            <span className="block text-pretty">{help}</span>
            <span className="text-muted-foreground block wrap-anywhere select-all">{name}</span>
          </li>
        ))}
      </ol>
      <p className="text-pretty">{text.missingNext}</p>
      {noticesTo && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <p className="text-pretty">{notices}</p>
          <CopyText text={noticesTo} label={text.copyAddress} />
        </div>
      )}
    </>
  );
}

/** Whether staff can book with a courier. */
export function CourierStanding({ courier }: { courier: Courier }) {
  const text = useWords(words);
  const { title, state, missing, noticesTo } = courier;
  return (
    <div className="grid gap-3">
      <p>
        <Mark tone={tones[state]}>{text.states[state]}</Mark>
      </p>
      <p className="text-pretty">{text.courier[state](title)}</p>
      <Missing keys={missing} notices={text.courierNotices(title)} noticesTo={noticesTo} />
    </div>
  );
}

function Couriers() {
  const query = useQuery(couriersQuery);
  return (
    <Loaded from={query}>
      {({ couriers }) =>
        couriers.map((courier) => (
          <Section key={courier.id} title={courier.title}>
            <CourierStanding courier={courier} />
          </Section>
        ))
      }
    </Loaded>
  );
}

/** The calculators in the site's code that can work out tax, and for which countries they do. */
function TaxCalculators() {
  const text = useWords(words);
  const { language, texts } = useUi();
  const countryName = useCountryName();
  const query = useQuery(taxProvidersQuery);
  return (
    <Loaded from={query}>
      {(calculators) =>
        calculators.providers.map(({ id, title, state, missing }) => {
          const { countries = [] } =
            calculatorsInUse(calculators).find((one) => one.id === id) ?? {};
          const names = new Intl.ListFormat(language).format(countries.map(countryName));
          return (
            <Section
              key={id}
              title={title}
              action={
                state === "ready" || state === "test"
                  ? undefined
                  : {
                      label: texts.tryAgain,
                      onAction: async () => {
                        await query.refetch({ throwOnError: true });
                      },
                    }
              }
            >
              <p>
                <Mark tone={tones[state]}>{text.states[state]}</Mark>
              </p>
              <p className="text-pretty">
                {countries.length ? text.taxFor(names) : text.taxForNone}{" "}
                <TextLink link={<Link to="/settings/tax" />}>{text.chooseTax}</TextLink>
              </p>
              {state !== "ready" && (
                <p className="text-pretty">{text.taxCalculator[state](title)}</p>
              )}
              <Missing keys={missing} />
            </Section>
          );
        })
      }
    </Loaded>
  );
}
