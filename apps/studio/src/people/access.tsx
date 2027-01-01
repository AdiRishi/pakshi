import { dayOf, dayText } from "@repo/definition/time";
import { Button, Loaded, Section, TextLink, toast, useFormat, type Action } from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { api, ask, type Answer } from "../api.ts";
import { useTitleOf } from "../fields/describe.ts";
import { useWords } from "../i18n/words.ts";
import { linkToRecord } from "../records/link.ts";
import { useCan } from "../shell/me.ts";
import { useClock, useSite } from "../shell/site.ts";
import { AccessDialog, useParts } from "./access-dialog.tsx";
import { everything, refreshPeople, useTitles } from "./data.ts";
import { words } from "./words.ts";

type Grant = Answer<"access.list">[number];

interface AccessProps {
  accountId: string;
  name: string;
  hasAccount: boolean;
}

/** What somebody may open on the website, and why. */
export function Access({ accountId, name, hasAccount }: AccessProps) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const clock = useClock();
  const client = useQueryClient();
  const { accounts, collections } = useSite();
  const canEdit = useCan()("people.edit");
  const parts = useParts();
  const titleOf = useTitleOf();
  const [isGiving, setIsGiving] = useState(false);
  const query = useQuery(ask("access.list", { accountId }));
  const titles = useTitles(
    (query.data ?? []).flatMap(({ collection, opens, through }) => [
      ...(opens === everything ? [] : [{ collection, id: opens }]),
      ...(through ? [through] : []),
    ]),
  );

  /** Somebody chose a last day, and the access ends with it. */
  const sayUntil = (until: number) =>
    dayOf(until, clock.timeZone) === dayOf(until - 1, clock.timeZone)
      ? text.until(momentInside(until))
      : text.untilDay(dayText(dayOf(until - 1, clock.timeZone), clock.locale, clock.today));
  const partOf = (collection: string) =>
    accounts?.opens.find((one) => one.collection === collection)?.label;
  const whatIs = ({ collection, opens }: Grant) => {
    const part = partOf(collection);
    if (part === undefined) return text.unseen;
    return opens === everything
      ? text.everythingIn(part)
      : text.oneIn(titleOf(titles, collection, opens), part);
  };
  const linkTo = ({ collection, opens }: Grant) => {
    const known = collections.find((one) => one.name === collection);
    return known && opens !== everything ? <Link {...linkToRecord(known, opens)} /> : undefined;
  };
  const end = (grant: Grant, what: string): Action => ({
    label: text.end,
    about: what,
    onAction: async () => {
      await api.call("access.end", { accountId, opens: { [grant.collection]: grant.opens } });
      toast.success(text.ended);
      await refreshPeople(client);
    },
    asks: {
      kind: "allow",
      question: text.endTitle,
      consequence: grant.opens === everything ? text.endAllWhy : text.endWhy(what),
      confirm: text.end,
    },
  });
  return (
    <Section
      title={text.access}
      action={
        canEdit && parts.length > 0
          ? { label: text.give, onAction: () => setIsGiving(true) }
          : undefined
      }
    >
      <Loaded from={query}>
        {(grants) =>
          grants.length === 0 ? (
            <p className="text-muted-foreground">{text.accessNone}</p>
          ) : (
            <ul aria-label={text.access} className="border-border divide-border divide-y border-y">
              {grants.map((grant) => {
                const { collection, opens, because, since, until, through } = grant;
                const what = whatIs(grant);
                const link = linkTo(grant);
                const lasts = until === null ? text.forGood : sayUntil(until);
                return (
                  <li
                    key={`${collection} ${opens} ${because} ${since} ${through?.id}`}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5"
                  >
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="font-semibold wrap-anywhere">
                        {link ? <TextLink link={link}>{what}</TextLink> : what}
                      </p>
                      <p className="text-muted-foreground">
                        {`${through ? text.through(titleOf(titles, through.collection, through.id)) : text.because[because]}, ${lasts}`}
                      </p>
                    </div>
                    {canEdit &&
                      because === "gift" &&
                      !through &&
                      partOf(collection) !== undefined && <Button {...end(grant, what)} />}
                  </li>
                );
              })}
            </ul>
          )
        }
      </Loaded>
      {isGiving && (
        <AccessDialog
          parts={parts}
          does="give"
          title={text.giveTitle(name)}
          why={() => (hasAccount ? text.giveWhy : text.giveWhyNoAccount)}
          send={async (opens, until) => {
            await api.call("access.give", { accountId, opens, until });
            toast.success(hasAccount ? text.given(name) : text.givenNoAccount(name));
            await refreshPeople(client);
          }}
          onClose={() => setIsGiving(false)}
        />
      )}
    </Section>
  );
}
