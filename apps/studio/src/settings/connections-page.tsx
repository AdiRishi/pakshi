import {
  CopyText,
  Loaded,
  Mark,
  Page,
  Section,
  toast,
  useFormat,
  useUi,
  type Tone,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api, type Answer } from "../api.ts";
import { attentionQuery } from "../home/attention.ts";
import { Problems } from "../home/problems.tsx";
import { useWords } from "../i18n/words.ts";
import { isBroken, providersQuery } from "../money/data.ts";
import { useSite } from "../shell/site.ts";
import { useBackToSettings } from "./back.tsx";
import { emailsQuery, emailStandingQuery } from "./emails/data.ts";
import { LettersConnection } from "./letters/connection.tsx";
import { words } from "./words.ts";

type Provider = Answer<"money.providers">[number];

/** What the site needs from outside, whether it works, and what somebody can do if it doesn't. */
export function ConnectionsPage() {
  const text = useWords(words);
  const { payments } = useSite();
  const attention = useQuery(attentionQuery);
  return (
    <Page title={text.pages.connections} back={useBackToSettings()}>
      <div className="grid max-w-2xl gap-10">
        {payments && <Payments />}
        <Emails />
        <LettersConnection />
        <Section title={text.failed} description={text.failedWhy}>
          <Loaded from={attention}>
            {(items) =>
              items.some(({ section }) => section === "problem") ? (
                <Problems items={items} />
              ) : (
                <p>{text.nothingFailed}</p>
              )
            }
          </Loaded>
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
            </>
          );
        }}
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

const emailTones: Record<Answer<"email.standing">["state"], Tone> = {
  ready: "good",
  unverified: "bad",
  refused: "bad",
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
