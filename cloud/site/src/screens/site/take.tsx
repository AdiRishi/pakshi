import { Button, Empty } from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useAction } from "pakshi/react";

import { takeSite } from "../../pages/site";
import { useWords } from "../../words";
import { Page } from "../frame/page";
import { words as listWords } from "../sites/words";
import { orSay } from "../use-do";
import { words } from "./words";

const route = getRouteApi("/_app/sites/$name_/take");

export function Take() {
  const { name } = route.useParams();
  const offer = route.useLoaderData();
  const text = useWords(words);
  const { title } = useWords(listWords);
  const { run } = useAction(takeSite);
  const back = { label: title, link: <Link to="/sites" /> };
  if (!offer)
    return (
      <Page title={name} back={back}>
        <Empty title={text.noOffer}>{text.noOfferWhy}</Empty>
      </Page>
    );
  const { by, team, isOnline, host } = offer;
  return (
    <Page title={text.takeTitle(name, team.name)} back={back}>
      <div className="grid max-w-prose gap-3">
        <p>{text.takeWhy(by)}</p>
        <p>{isOnline ? text.takeOnline(host) : text.takeOffline}</p>
        <p>{text.takeRest}</p>
        <div>
          <Button
            label={text.take}
            variant="solid"
            onAction={async () => {
              await orSay(run)({ name, team: team.id });
            }}
          />
        </div>
      </div>
    </Page>
  );
}
