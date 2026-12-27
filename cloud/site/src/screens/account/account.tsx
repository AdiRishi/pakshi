import { Button, RadioField, Section, useFormat } from "@repo/ui";
import { getRouteApi } from "@tanstack/react-router";
import { useAction } from "pakshi/react";

import { Account as OwnDetails } from "../../blocks/account";
import { chooseLanguage, disconnectComputer } from "../../pages/frame";
import { useWords } from "../../words";
import { LoginCommand, useMe } from "../frame/frame";
import { Lines } from "../frame/lines";
import { Page } from "../frame/page";
import { orSay } from "../use-do";
import { words } from "./words";

const route = getRouteApi("/_app/account");

export function Account() {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const { language, isAdministrator } = useMe();
  const { account, computers, loginDays } = route.useLoaderData();
  const disconnecting = useAction(disconnectComputer);
  const choosing = useAction(chooseLanguage);
  return (
    <Page title={text.title}>
      <div className="grid max-w-xl grid-cols-[minmax(0,1fr)] gap-4">
        <Section title={text.computers} description={text.computersWhy(loginDays)}>
          {computers.length ? (
            <Lines>
              {computers.map(({ id, computer, grant, usedAt }) => {
                const access = grant ? text.oneSite[grant.access](grant.project) : text.allSites;
                return (
                  <li key={id} className="flex items-center justify-between gap-4 py-3" data-line>
                    <span className="min-w-0 wrap-anywhere">
                      <span className="block font-medium">{computer}</span>
                      <span className="block">{access}</span>
                      <span className="text-muted-foreground">
                        {text.lastUsed(momentInside(usedAt.getTime()))}
                      </span>
                    </span>
                    <Button
                      label={text.disconnect}
                      about={`${computer}, ${access}`}
                      onAction={async () => {
                        await orSay(disconnecting.run)({ id });
                      }}
                      asks={{
                        kind: "stop",
                        question: text.disconnectAsk(computer),
                        consequence: text.disconnectWhy(access),
                        confirm: text.disconnect,
                      }}
                    />
                  </li>
                );
              })}
            </Lines>
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              <p>{text.none}</p>
              <LoginCommand label={text.copyCommand} />
            </div>
          )}
        </Section>
        <RadioField
          label={text.language}
          value={language}
          onChange={(next) => {
            if (next) choosing.run({ language: next }).catch(reportError);
          }}
          choices={(["en", "fr"] as const).map((value) => ({
            value,
            label: text.languages[value],
          }))}
        />
        <OwnDetails account={account} isAdministrator={isAdministrator} />
      </div>
    </Page>
  );
}
