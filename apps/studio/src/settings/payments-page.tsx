import { CopyText, Loaded, Mark, Page, Section, useUi, type Tone } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";

import type { Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { isBroken, providersQuery } from "../money/data.ts";
import { useBackToSettings } from "./back.tsx";
import { words } from "./words.ts";

type Provider = Answer<"money.providers">[number];

/** Who collects the money, whether that works, and what to do if it doesn't. */
export function PaymentSettings() {
  const text = useWords(words);
  const { texts } = useUi();
  const query = useQuery(providersQuery);
  return (
    <Page title={text.pages.payments} back={useBackToSettings()}>
      <Loaded from={query}>
        {(providers) => (
          <div className="grid max-w-2xl gap-10">
            {providers.map((provider) => (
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
            ))}
          </div>
        )}
      </Loaded>
    </Page>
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
