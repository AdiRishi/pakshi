import { Button, Empty, Facts, Section, useFormat } from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useAction } from "pakshi/react";

import { declineSite, takeSite } from "../../pages/site";
import { useWords } from "../../words";
import { Page } from "../frame/page";
import { words as listWords } from "../sites/words";
import { orSay } from "../use-do";
import { words } from "./words";

const route = getRouteApi("/_app/sites/$name_/take");

/** Where an owner decides whether their organization takes over a site of another one. */
export function Take() {
  const { name } = route.useParams();
  const offer = route.useLoaderData();
  const text = useWords(words);
  const { title } = useWords(listWords);
  const { momentInside } = useFormat();
  const taking = useAction(takeSite);
  const declining = useAction(declineSite);
  const back = { label: title, link: <Link to="/sites" /> };
  if (!offer)
    return (
      <Page title={name} back={back}>
        <Empty title={text.noOffer}>{text.noOfferWhy}</Empty>
      </Page>
    );
  const { id: offerId, by, at, from, organization, isOnline, host } = offer;
  return (
    <Page title={text.takeTitle(name, organization)} back={back}>
      <div className="grid max-w-2xl gap-4">
        <Section title={text.offer}>
          <Facts
            items={[
              [text.takeFrom, from],
              [text.takeTo, organization],
              [text.takeBy, by],
              [text.takeWhen, momentInside(at.getTime())],
            ]}
          />
        </Section>
        <Section title={text.takeStays}>
          <ul className="grid list-disc gap-1.5 ps-4">
            <li>{isOnline ? text.takeOnline(host) : text.takeOffline}</li>
            <li>{text.takeSource}</li>
            <li>{text.takeStudio}</li>
          </ul>
        </Section>
        <Section title={text.takeEnds}>
          <ul className="grid list-disc gap-1.5 ps-4">
            <li>{text.takeAccess(from)}</li>
            <li>{text.takeKeys}</li>
          </ul>
        </Section>
        <div className="flex flex-wrap gap-2">
          <Button
            label={text.take}
            variant="solid"
            onAction={async () => {
              await orSay(taking.run)({ name, offerId });
            }}
          />
          <Button
            label={text.decline}
            asks={{
              kind: "stop",
              question: text.declineAsk(name),
              consequence: text.declineWhy(from, by),
              confirm: text.decline,
            }}
            onAction={async () => {
              await orSay(declining.run)({ name, offerId });
            }}
          />
        </div>
      </div>
    </Page>
  );
}
