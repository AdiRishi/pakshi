import { Facts, Loaded, Section, TextLink } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ask } from "../../api.ts";
import { canTryEmail, emailStandingQuery } from "../../emails/data.ts";
import { useWords } from "../../i18n/words.ts";
import { useMayOpen } from "../../shell/menu.tsx";
import { words } from "../words.ts";
import type { otherOwner } from "./data.ts";
import { recoveryWords } from "./recovery-words.ts";

export function RecoveryOptions({ other }: { other: NonNullable<ReturnType<typeof otherOwner>> }) {
  const text = useWords(recoveryWords);
  const { emailStates, pages, yourAccount } = useWords(words);
  const connections = useMayOpen()("/settings/connections");
  const email = useQuery({ ...emailStandingQuery, enabled: connections, staleTime: 0 });
  const codes = useQuery({ ...ask("staff.recovery_options", {}), gcTime: 0, staleTime: 0 });
  return (
    <Section title={text.review}>
      <Facts
        items={[
          [text.owners, text[other]],
          [
            text.email,
            connections && (
              <Loaded key="email" from={email}>
                {(standing) => (
                  <>
                    <p>{standing.from === null ? text.noEmail : emailStates[standing.state]}</p>
                    <TextLink link={<Link to="/settings/connections" />}>
                      {canTryEmail(standing) ? text.test : pages.connections}
                    </TextLink>
                  </>
                )}
              </Loaded>
            ),
          ],
          [
            text.codes,
            <Loaded key="codes" from={codes}>
              {(state) => (
                <>
                  <p>{text[state]}</p>
                  <TextLink link={<Link to="/me" />}>{yourAccount}</TextLink>
                </>
              )}
            </Loaded>,
          ],
        ]}
      />
    </Section>
  );
}
