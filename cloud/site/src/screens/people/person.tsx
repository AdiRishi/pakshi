import { type Action, Button, Facts, Notice, Section, TextLink, toast, useFormat } from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { ShieldCheck, UserMinus } from "lucide-react";
import { useAction } from "pakshi/react";

import { useDeeds } from "../../deeds/words";
import { chooseAdministrator, removeFromAll } from "../../pages/people";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { orSay } from "../use-do";
import { useOpenPoints } from "./open-points";
import { words } from "./words";

const route = getRouteApi("/_app/people/$id");

export function Person() {
  const person = route.useLoaderData();
  const {
    id,
    email,
    isMe,
    isAdministrator,
    removed,
    teams,
    computers,
    keys,
    known,
    staying,
    sameMailbox,
  } = person;
  const { organization } = useMe();
  const text = useWords(words);
  const describe = useDeeds();
  const describeOpen = useOpenPoints();
  const { momentInside } = useFormat();
  const choosing = useAction(chooseAdministrator);
  const removing = useAction(removeFromAll);
  const name = person.name ?? email;

  const remove: Action = {
    label: text.remove(organization),
    icon: <UserMinus aria-hidden />,
    onAction: async () => {
      await orSay(removing.run)({ id });
      toast.success(text.removeDone(name));
    },
    asks: {
      kind: "delete",
      question: text.removeAsk(name, organization),
      consequence: text.removeWhy,
      confirm: text.remove(organization),
    },
  };
  const administrator: Action = {
    label: isAdministrator ? text.endAdministrator : text.makeAdministrator,
    icon: <ShieldCheck aria-hidden />,
    onAction: async () => {
      await orSay(choosing.run)({ id, isOne: !isAdministrator });
    },
    asks: {
      kind: "allow",
      question: isAdministrator ? text.endAdministratorAsk(name) : text.makeAdministratorAsk(name),
      consequence: isAdministrator ? text.endAdministratorWhy : text.makeAdministratorWhy,
      confirm: isAdministrator ? text.endAdministrator : text.makeAdministrator,
    },
  };
  const canChange = !isMe && !removed;
  const list = (items: readonly string[]) =>
    items.length > 0 && (
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    );
  return (
    <Page
      title={name}
      back={{ label: text.people, link: <Link to="/people" /> }}
      facts={[person.name && email, isAdministrator && text.roles.administrator]
        .filter(Boolean)
        .join(", ")}
      actions={canChange ? [remove] : []}
      more={canChange ? [[administrator]] : []}
    >
      <div className="grid max-w-2xl gap-8">
        {removed && (
          <Notice
            tone={removed.open ? "waiting" : "good"}
            title={text.removedBy(removed.by, momentInside(removed.at.getTime()))}
          >
            {removed.open ? (
              <div className="grid justify-items-start gap-2">
                <p className="font-semibold">{text.stillOpen}</p>
                {list(describeOpen(removed.open))}
                <p>{text.openWhy}</p>
                <Button
                  label={text.tryAgain}
                  onAction={async () => {
                    await orSay(removing.run)({ id });
                    toast.success(text.triedAgain);
                  }}
                />
              </div>
            ) : (
              `${text.allDone}. ${text.inviteAgain}`
            )}
          </Notice>
        )}
        {!removed && (
          <Section title={text.ends}>
            {teams.length || computers.length || keys.length ? (
              <Facts
                items={[
                  [
                    text.inTeams,
                    list(
                      teams.map(({ name, role }) => `${name}, ${text.roles[role].toLowerCase()}`),
                    ),
                  ],
                  [text.computers, list(computers)],
                  [text.keys, list(keys.map(({ name, project }) => text.keyOf(name, project)))],
                ]}
              />
            ) : (
              <p className="text-muted-foreground">{text.nothingEnds}</p>
            )}
          </Section>
        )}
        <Section title={text.knows} {...(known.length > 0 && { description: text.knowsWhy })}>
          {known.length ? (
            <ul className="grid gap-1.5">
              {known.map((deed) => (
                <li key={deed.id} data-line>
                  {describe(deed)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">{text.knowsNothing}</p>
          )}
        </Section>
        {staying.length > 0 && (
          <Section title={text.staying} description={text.stayingWhy}>
            {list(staying.map(({ email, project, why }) => text.stays[why](email, project)))}
          </Section>
        )}
        {sameMailbox.length > 0 && (
          <Section title={text.sameMailbox} description={text.sameMailboxWhy}>
            <ul className="grid gap-1.5">
              {sameMailbox.map((other) => (
                <li key={other.id}>
                  <TextLink link={<Link to="/people/$id" params={{ id: other.id }} />}>
                    {other.name}
                  </TextLink>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </Page>
  );
}
