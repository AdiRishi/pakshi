import { Loaded, Mark, Section, type Tone } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";

import { useWords } from "../../i18n/words.ts";
import { setupQuery } from "../../letters/data.ts";
import type { Setup } from "../../letters/pretended.ts";
import { words } from "./words.ts";

export const tonesOfLetters: Record<Setup["service"]["state"], Tone> = {
  ready: "good",
  missing: "bad",
  waiting: "waiting",
};

/** The service that sends the letters, which isn't the one for codes and receipts. */
export function LettersConnection() {
  const text = useWords(words);
  const query = useQuery(setupQuery);
  return (
    <Loaded from={query}>
      {({ service: { title, state }, from }) => (
        <Section title={text.connection(title)}>
          <p>
            <Mark tone={tonesOfLetters[state]}>{text.states[state]}</Mark>
          </p>
          <p className="text-pretty">{state === "ready" ? text.ready(from) : text[state](title)}</p>
          {state === "missing" && (
            <>
              <ol className="border-border divide-border divide-y border-y">
                <li data-line className="py-3">
                  <span className="block text-pretty">{text.token}</span>
                  <span className="text-muted-foreground block wrap-anywhere select-all">
                    POSTMARK_TOKEN
                  </span>
                </li>
              </ol>
              <p className="text-pretty">{text.missingNext}</p>
              <p className="text-pretty">{text.waiting(title)}</p>
            </>
          )}
        </Section>
      )}
    </Loaded>
  );
}
