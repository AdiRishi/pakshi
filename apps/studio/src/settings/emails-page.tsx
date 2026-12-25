import { Loaded, Mark, Notice, Page, Section } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ask } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useBackToSettings } from "./back.tsx";
import { words } from "./words.ts";

export function EmailSettings() {
  const text = useWords(words);
  const team = useQuery(ask("staff.list", {}));
  return (
    <Page title={text.pages.emails} back={useBackToSettings()}>
      <div className="max-w-2xl">
        <Section
          title={text.whoGetsEmails}
          description={text.whoGetsEmailsWhy}
          action={{ label: text.yourAccount, link: <Link to="/me" /> }}
        >
          <Loaded from={team}>
            {({ members }) => (
              <>
                {!members.some(({ getsEmails }) => getsEmails) && (
                  <Notice tone="waiting" title={text.nobodyGets}>
                    {text.nobodyGetsWhy}
                  </Notice>
                )}
                <ul className="border-border divide-border divide-y border-y">
                  {members.map(({ id, name, email, getsEmails }) => (
                    <li
                      key={id}
                      data-line
                      className="flex flex-wrap items-baseline justify-between gap-x-4 py-2.5"
                    >
                      <span className="min-w-0">
                        <span className="block font-semibold wrap-anywhere">{name}</span>{" "}
                        <span className="text-muted-foreground block wrap-anywhere">{email}</span>
                      </span>
                      <Mark tone={getsEmails ? "good" : "neutral"}>
                        {getsEmails ? text.gets : text.getsNone}
                      </Mark>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Loaded>
        </Section>
      </div>
    </Page>
  );
}
