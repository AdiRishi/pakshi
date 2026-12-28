import {
  type Action,
  CopyText,
  Facts,
  Loading,
  NextStep,
  Notice,
  Section,
  TextLink,
  useFormat,
} from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { useAction, useQuery } from "pakshi/react";
import type { ReactNode } from "react";
import { useState } from "react";

import { putSiteOnline, readSiteDeeds, undoDeletion } from "../../pages/site";
import { useWords } from "../../words";
import { Outside } from "../anchor";
import { useMe } from "../frame/frame";
import { places } from "../sites/words";
import { orSay } from "../use-do";
import { Attention } from "./attention";
import { DeedLines } from "./deeds";
import { useSite } from "./frame";
import { Launch } from "./launch";
import { PreviewList } from "./previews";
import { words } from "./words";

/** So many previews stand here. Their own page has all of them. */
const shownPreviews = 3;

export function Overview() {
  const site = useSite();
  const { name, live, visitors, runtime, team, canChange, previews, restoring } = site;
  const text = useWords(words);
  const placeText = useWords(places);
  const { hasTeams } = useMe();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <Now />
        {live && canChange && <Production />}
        <Attention />
        {!live && canChange && !restoring && <Launch />}
        {previews.length > 0 && canChange && (
          <PreviewList key={name} most={shownPreviews} title={text.toReview} />
        )}
        <Section title={text.happened}>
          <Happened />
        </Section>
      </div>
      <aside className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <Section title={text.details}>
          <Facts
            items={[
              [
                text.team,
                hasTeams && (
                  <TextLink link={<Link to="/teams/$id" params={{ id: team.id }} />}>
                    {team.name}
                  </TextLink>
                ),
              ],
              [text.place, visitors && placeText[visitors]],
              [text.version, runtime],
            ]}
          />
        </Section>
        {live?.hasSource && canChange && (
          <Section title={text.elsewhere} description={text.elsewhereWhy}>
            <CopyText text={`npx @pakshi/cli pull ${name}`} label={text.copyCommand} />
          </Section>
        )}
      </aside>
    </div>
  );
}

/** What visitors get, and since when. */
function Production() {
  const { name, live, address, published, isSpreading } = useSite();
  const text = useWords(words);
  const { moment } = useFormat();
  if (!live) return null;
  return (
    <Section
      title={text.production}
      action={{
        label: text.allReleases,
        link: <Link to="/sites/$name/releases" params={{ name }} />,
      }}
    >
      <p className="text-lg font-semibold">
        <TextLink link={<Outside href={address} />}>{new URL(address).host}</TextLink>
      </p>
      {isSpreading && <p className="text-muted-foreground">{text.spreading}</p>}
      <dl className="border-border -mx-(--ui-inset) -mb-(--ui-inset) grid grid-cols-2 border-t md:grid-cols-4">
        <Cell label={text.releaseLabel}>{live.release}</Cell>
        <Cell label={text.build}>
          <code className="bg-transparent p-0">{live.build.slice(0, 8)}</code>
        </Cell>
        <Cell label={text.publishedBy}>{publisherOf(published, text)}</Cell>
        <Cell label={text.publishedAt}>{moment(live.since.getTime())}</Cell>
      </dl>
    </Section>
  );
}

const Cell = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <div className="border-border min-w-0 px-(--ui-inset) py-3 even:max-md:border-s nth-[n+3]:max-md:border-t not-first:md:border-s">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="font-semibold wrap-anywhere">{children}</dd>
  </div>
);

/** Who put a release online, and with which key. */
export const publisherOf = (
  who: { readonly by: string | null; readonly deployKey: string | null } | null,
  text: Pick<(typeof words)["en"], "nobody" | "withKey">,
) => {
  if (!who?.by) return text.nobody;
  return who.deployKey === null ? who.by : text.withKey(who.by, who.deployKey);
};

/** What was stopped on purpose, or is on its way right now. */
function Now() {
  const { name, isLead, live, state, takenOffline, dataGoesAt, deletedBy, working, restoring } =
    useSite();
  const text = useWords(words);
  const { momentInside } = useFormat();
  const online = useAction(putSiteOnline);
  const undelete = useAction(undoDeletion);
  const stopped = state === "paused" ? text.paused : text.offline;
  const allow = (
    label: string,
    question: string,
    consequence: string,
    onAction: () => Promise<void>,
  ): Action => ({
    label,
    onAction,
    asks: { kind: "publish", question, consequence, confirm: label },
  });
  return (
    <div className="grid gap-3 empty:hidden" aria-live="polite">
      {dataGoesAt && (
        <NextStep
          title={text.deletedNow(deletedBy)}
          action={
            isLead
              ? allow(text.bringBack, text.bringBackAsk(name), text.bringBackWhy, () =>
                  orSay(undelete.run)({ name }),
                )
              : undefined
          }
        >
          {text.deletedWhy(momentInside(dataGoesAt.getTime()))}
        </NextStep>
      )}
      {takenOffline && !dataGoesAt && (
        <NextStep
          title={stopped.now(takenOffline.by)}
          action={
            isLead
              ? allow(stopped.end, stopped.endAsk(name), stopped.endWhy, () =>
                  orSay(online.run)({ name }),
                )
              : undefined
          }
        >
          {takenOffline.why && <p className="wrap-anywhere">{takenOffline.why}</p>}
          <p>{stopped.why}</p>
        </NextStep>
      )}
      {working !== null && (
        <Notice
          tone="waiting"
          title={live ? text.working : restoring ? text.gettingReady : text.goingOnline}
        >
          {working}
        </Notice>
      )}
    </div>
  );
}

function Happened() {
  const { name } = useSite();
  const text = useWords(words);
  const [cursor, setCursor] = useState<string | null>(null);
  const { data } = useQuery(readSiteDeeds, { name, cursor });
  if (!data) return <Loading />;
  return (
    <DeedLines label={text.happened} deeds={data} isFirst={cursor === null} onCursor={setCursor} />
  );
}
