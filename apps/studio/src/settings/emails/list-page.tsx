import { LinkList, Loaded, Mark, Section } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { Page } from "../../shell/page.tsx";
import { useBackToSettings } from "../back.tsx";
import { words as settingsWords } from "../words.ts";
import { emailsQuery, logoQuery } from "./data.ts";
import { LogoForm } from "./logo.tsx";
import { WhoGetsThem } from "./who-gets-them.tsx";
import { words } from "./words.ts";

/** What the website sends, and who on the team hears from it. */
export function EmailsPage() {
  const { pages } = useWords(settingsWords);
  const can = useCan();
  return (
    <Page title={pages.emails} back={useBackToSettings()}>
      <div className="grid max-w-3xl gap-4">
        {can("settings.edit") && <AutomaticEmails />}
        {can("staff.edit") && <WhoGetsThem />}
      </div>
    </Page>
  );
}

const groups = ["site", "shop", "payments", "accounts"] as const;

function AutomaticEmails() {
  const text = useWords(words);
  const emails = useQuery(emailsQuery);
  const logo = useQuery(logoQuery);
  return (
    <Loaded from={emails}>
      {(all) =>
        all.length > 0 && (
          <Section title={text.automatic} description={text.automaticWhy}>
            <div className="grid gap-8">
              <Loaded from={logo}>{(now) => <LogoForm logo={now} />}</Loaded>
              {groups.map((group) => {
                const own = all.filter(({ id }) => id.startsWith(`${group}.`));
                return (
                  own.length > 0 && (
                    <div key={group}>
                      <h3 className="mb-1 font-semibold">{text.groups[group]}</h3>
                      <LinkList
                        label={text.groups[group]}
                        rows={own.map(({ id, title, when, changed }) => ({
                          id,
                          label: title,
                          detail: when,
                          end: changed.length ? <Mark>{text.ownWords}</Mark> : undefined,
                          link: <Link to="/settings/emails/$id" params={{ id }} />,
                        }))}
                      />
                    </div>
                  )
                );
              })}
            </div>
          </Section>
        )
      }
    </Loaded>
  );
}
