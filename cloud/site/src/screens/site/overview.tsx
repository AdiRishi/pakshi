import {
  type Action,
  CopyText,
  Facts,
  Loading,
  NextStep,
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
import { words as frameWords } from "../frame/words";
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
  const { address } = useMe();
  const { name, live, visitors, runtime, canChange, restoring, permissions } = site;
  const text = useWords(words);
  const { previews } = useWords(frameWords);
  const placeText = useWords(places);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <Stopped />
        {live && canChange && <Production />}
        <Attention />
        {!live &&
          canChange &&
          !restoring &&
          (permissions.includes("previews.create") || permissions.includes("releases.deploy")) && (
            <Launch />
          )}
        {canChange && permissions.includes("previews.read") && (
          <PreviewList key={name} most={shownPreviews} title={previews} />
        )}
        {permissions.includes("activity.read") && (
          <Section title={text.happened}>
            <Happened />
          </Section>
        )}
      </div>
      <aside className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <Section title={text.details}>
          <Facts
            items={[
              [text.place, visitors && placeText[visitors]],
              [text.version, runtime],
            ]}
          />
        </Section>
        {live?.hasSource && canChange && permissions.includes("source.read") && (
          <Section title={text.elsewhere} description={text.elsewhereWhy}>
            <CopyText
              text={`PAKSHI_CLOUD=${address} npx @pakshi/cli pull ${name}`}
              label={text.copyCommand}
            />
          </Section>
        )}
      </aside>
    </div>
  );
}

/** What visitors get, and since when. */
function Production() {
  const { name, live, address, published, isSpreading, permissions } = useSite();
  const text = useWords(words);
  const { moment } = useFormat();
  if (!live) return null;
  return (
    <Section
      title={text.production}
      action={
        permissions.includes("releases.read")
          ? {
              label: text.allReleases,
              link: <Link to="/sites/$name/releases" params={{ name }} />,
            }
          : undefined
      }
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
        {permissions.includes("releases.read") && (
          <Cell label={text.publishedBy}>{publisherOf(published, text)}</Cell>
        )}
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

/** What was stopped on purpose, and the way back. */
function Stopped() {
  const { name, permissions, state, takenOffline, dataGoesAt, deletedBy } = useSite();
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
            permissions.includes("site.delete")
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
            permissions.includes("site.availability")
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
