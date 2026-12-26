import { CopyText, Loaded, Mark, Page, Section, useFormat, useUi, type Tone } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";

import type { Answer } from "../api.ts";
import { attentionQuery } from "../home/attention.ts";
import { Problems } from "../home/problems.tsx";
import { useWords } from "../i18n/words.ts";
import { isBroken, providersQuery } from "../money/data.ts";
import { useSite } from "../shell/site.ts";
import { useBackToSettings } from "./back.tsx";
import { emailStandingQuery } from "./emails/data.ts";
import { words } from "./words.ts";

type Provider = Answer<"money.providers">[number];

/** What the site needs from outside, whether it works, and what somebody can do if it doesn't. */
export function ConnectionsPage() {
  const text = useWords(words);
  const { payments } = useSite();
  const { data: items } = useQuery(attentionQuery);
  const hasFailed = items?.some(({ section }) => section === "problem");
  return (
    <Page title={text.pages.connections} back={useBackToSettings()}>
      <div className="grid max-w-2xl gap-10">
        {payments && <Payments />}
        <Emails />
        <Section title={text.failed} description={text.failedWhy}>
          {hasFailed && items ? <Problems items={items} /> : items && <p>{text.nothingFailed}</p>}
        </Section>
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
  const { momentInside } = useFormat();
  const query = useQuery(emailStandingQuery);
  return (
    <Section title={text.pages.emails}>
      <Loaded from={query}>
        {({ state, from, lastSentAt }) =>
          from === null ? (
            <>
              <p>
                <Mark tone="neutral">{text.sendsNone}</Mark>
              </p>
              <p className="text-pretty">{text.sendsNoneWhy}</p>
            </>
          ) : (
            <>
              <p>
                <Mark tone={tones[state]}>{text.states[state]}</Mark>
              </p>
              <p className="text-pretty">
                {text.sends[state](from)}
                {state === "ready" &&
                  lastSentAt !== null &&
                  ` ${text.lastSent(momentInside(lastSentAt))}`}
              </p>
            </>
          )
        }
      </Loaded>
    </Section>
  );
}

const tones: Record<Provider["state"], Tone> = {
  ready: "good",
  test: "waiting",
  missing: "bad",
  refused: "bad",
  unclear: "waiting",
  pretend: "neutral",
};

function OneProvider({ provider }: { provider: Provider }) {
  const text = useWords(words);
  const { language } = useUi();
  const { title, state, missing, said, noticesTo } = provider;
  const currencies = new Intl.ListFormat(language).format(provider.currencies);
  return (
    <>
      <p>
        <Mark tone={tones[state]}>{text.states[state]}</Mark>
      </p>
      <p className="text-pretty">{text[state](currencies, title)}</p>
      {missing.length > 0 && (
        <>
          <ol className="border-border divide-border divide-y border-y">
            {missing.map(({ name, help }) => (
              <li key={name} data-line className="py-3">
                <span className="block text-pretty">{help}</span>
                <span className="text-muted-foreground block wrap-anywhere select-all">{name}</span>
              </li>
            ))}
          </ol>
          <p className="text-pretty">{text.missingNext}</p>
          {noticesTo && (
            <div className="grid gap-2">
              <p className="text-pretty">{text.notices(title)}</p>
              <CopyText text={noticesTo} label={text.copyAddress} />
            </div>
          )}
        </>
      )}
      {said && <p className="text-muted-foreground wrap-anywhere">{text.said(said)}</p>}
    </>
  );
}
