import {
  type Action,
  askAndRun,
  Button,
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
import { useState } from "react";

import { keepLive, bringInLine } from "../../pages/installation";
import {
  keepInTeam,
  openOwnerLink,
  planPreview,
  publishPreview,
  putSiteOnline,
  readSiteDeeds,
  rewindSite,
  stopPreview,
  undoDeletion,
} from "../../pages/site";
import { useWords } from "../../words";
import { Outside } from "../anchor";
import { LoginCommand, useMe } from "../frame/frame";
import { places } from "../sites/words";
import { orSay } from "../use-do";
import { DeedLines } from "./deeds";
import { useSite } from "./frame";
import { words } from "./words";

export function Overview() {
  const site = useSite();
  const { name, live, ownAddress, address, studio, state, team, visitors, runtime } = site;
  const text = useWords(words);
  const placeText = useWords(places);
  const { hasTeams } = useMe();
  const isOffline = state === "offline" || state === "deleted";
  const isNew = !live && !site.working && !site.refused && !isOffline && !site.restoring;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid min-w-0 gap-4">
        <Now />
        {site.preview && !isOffline && <Preview />}
        {isNew && (
          <>
            <StartAgent />
            <Start />
          </>
        )}
        {live?.hasSource && !isOffline && (
          <Section title={text.elsewhere} description={text.elsewhereWhy}>
            <CopyText text={`npx @pakshi/cli pull ${name}`} label={text.copyCommand} />
          </Section>
        )}
        <Section title={text.happened}>
          <Happened />
        </Section>
      </div>
      <aside className="ui-panel min-w-0">
        <Facts
          items={[
            [
              text.address,
              <TextLink key="address" link={<Outside href={address} />}>
                {new URL(address).host}
              </TextLink>,
            ],
            ["", address !== ownAddress && new URL(ownAddress).host],
            [
              text.studio,
              live && <TextLink link={<Outside href={studio} />}>{new URL(studio).host}</TextLink>,
            ],
            [text.team, hasTeams && team.name],
            [text.place, visitors && placeText[visitors]],
            [text.version, runtime],
          ]}
        />
      </aside>
    </div>
  );
}

/** What is wrong or on its way, what waits for somebody first. */
function Now() {
  const site = useSite();
  const { name, isLead, isAdministrator, live, offer, rewind } = site;
  const text = useWords(words);
  const { momentInside } = useFormat();
  const inside = (date: Date) => momentInside(date.getTime());
  const online = useAction(putSiteOnline);
  const undelete = useAction(undoDeletion);
  const keeping = useAction(keepInTeam);
  const keepingLive = useAction(keepLive);
  const making = useAction(bringInLine);
  const rewinding = useAction(rewindSite);
  const owning = useAction(openOwnerLink);

  const allow = (
    label: string,
    question: string,
    consequence: string,
    onAction: () => Promise<void>,
  ) =>
    ({
      label,
      onAction,
      asks: { kind: "publish", question, consequence, confirm: label },
    }) satisfies Action;

  return (
    <div className="grid gap-3 empty:hidden" aria-live="polite">
      {site.dataGoesAt && (
        <NextStep
          title={text.deletedNow(site.deletedBy)}
          action={
            isLead
              ? allow(text.bringBack, text.bringBackAsk(name), text.bringBackWhy, () =>
                  orSay(undelete.run)({ name }),
                )
              : undefined
          }
        >
          {text.deletedWhy(inside(site.dataGoesAt))}
        </NextStep>
      )}
      {site.takenOffline && !site.dataGoesAt && (
        <NextStep
          title={text.offlineNow(site.takenOffline.by)}
          action={
            isLead
              ? allow(text.putOnline, text.putOnlineAsk(name), text.putOnlineWhy, () =>
                  orSay(online.run)({ name }),
                )
              : undefined
          }
        >
          {site.takenOffline.why && <p className="wrap-anywhere">{site.takenOffline.why}</p>}
          <p>{text.offlineWhy}</p>
        </NextStep>
      )}
      {site.working !== null && (
        <Notice
          tone="waiting"
          title={live ? text.working : site.restoring ? text.gettingReady : text.goingOnline}
        >
          {site.working}
        </Notice>
      )}
      {site.trouble !== null && (
        <Notice
          tone="bad"
          title={text.trouble}
          actions={
            isAdministrator && site.working === null
              ? [
                  allow(text.keepLive, text.keepLiveAsk(name), text.keepLiveWhy, () =>
                    orSay(keepingLive.run)({ name }),
                  ),
                  allow(text.makeAgain, text.makeAgainAsk(name), text.makeAgainWhy, () =>
                    orSay(making.run)({ name }),
                  ),
                ]
              : []
          }
        >
          {isAdministrator ? site.trouble : text.troubleFor}
        </Notice>
      )}
      {site.refused && (
        <Notice tone="bad" title={text.refused}>
          <p className="wrap-anywhere whitespace-pre-wrap">{site.refused.reason}</p>
          {live && live.build !== site.refused.build && (
            <p className="text-muted-foreground mt-1">{text.refusedStill}</p>
          )}
        </Notice>
      )}
      {site.needsOwner && (
        <Notice
          tone="waiting"
          title={text.needsOwner}
          actions={
            isLead
              ? [
                  {
                    label: text.becomeOwner,
                    onAction: async () => {
                      const { url } = await orSay(owning.run)({ name, email: null });
                      window.location.assign(url);
                    },
                  },
                ]
              : []
          }
        >
          {text.needsOwnerWhy}
        </Notice>
      )}
      {site.stoppedDomain !== null && !site.takenOffline && !site.dataGoesAt && (
        <Notice
          tone="bad"
          title={text.stopped(site.stoppedDomain)}
          actions={[
            {
              label: text.toDomains,
              link: <Link to="/sites/$name/settings" params={{ name }} hash="domains" />,
            },
          ]}
        >
          {text.stoppedWhy(new URL(site.address).host)}
        </Notice>
      )}
      {offer !== null && (
        <Notice
          title={text.offered(offer.team)}
          actions={
            isLead
              ? [
                  {
                    label: text.keepIt,
                    onAction: async () => {
                      await orSay(keeping.run)({ name, offerId: offer.id });
                    },
                  },
                ]
              : []
          }
        >
          {text.offeredWhy}
        </Notice>
      )}
      {site.restoring && !site.takenOffline && !site.dataGoesAt && (
        <Notice tone="waiting" title={text.restoring}>
          <p>{text.restoringWhy}</p>
          <div className="mt-2">
            <CopyText text="npx pakshi restore <folder>" label={text.copyCommand} />
          </div>
        </Notice>
      )}
      {rewind && !rewind.doneAt && site.working === null && (
        <Notice tone="waiting" title={text.rewindWaits}>
          {text.rewindWaitsWhy(inside(rewind.to))}
        </Notice>
      )}
      {rewind?.doneAt && rewind.problem !== null && isRecent(rewind.doneAt) && (
        <Notice tone="bad" title={text.rewindFailed}>
          {text.rewindFailedWhy(inside(rewind.to))} {rewind.problem}
        </Notice>
      )}
      {rewind?.doneAt && rewind.undo && isRecent(rewind.doneAt) && (
        <Notice title={text.rewound} actions={isLead ? [undoOf(rewind.undo)] : []}>
          {text.rewoundWhy(inside(rewind.doneAt), inside(rewind.to))}
        </Notice>
      )}
      {site.missingKeys.length > 0 && live && !site.takenOffline && !site.dataGoesAt && (
        <Notice
          tone="waiting"
          title={text.cantPay}
          actions={[
            {
              label: text.setThem,
              link: <Link to="/sites/$name/settings" params={{ name }} hash="secrets" />,
            },
          ]}
        >
          {text.cantPayWhy(
            site.missingKeys.map(({ name }) => name).join(", "),
            [...new Set(site.missingKeys.map(({ company }) => company))].join(", "),
          )}
        </Notice>
      )}
    </div>
  );

  function undoOf(to: Date): Action {
    return {
      label: text.undoRewind,
      onAction: async () => {
        await orSay(rewinding.run)({ name, to });
      },
      asks: {
        kind: "delete",
        question: text.undoRewindAsk,
        consequence: text.undoRewindWhy,
        confirm: text.undoRewind,
      },
    };
  }
}

/** After a day, only the settings have it. */
const isRecent = (done: Date) => done.getTime() > Date.now() - 24 * 60 * 60 * 1000;

function Preview() {
  const { name, preview, working, newerThanPreview } = useSite();
  const text = useWords(words);
  const { momentInside, day } = useFormat();
  const publishing = useAction(publishPreview);
  const stopping = useAction(stopPreview);
  if (!preview) return null;
  const { address, build, buildId, until, isLive } = preview;

  /** The question says what the version leaves behind, so it is asked for right before. */
  async function ask() {
    const plan = await planPreview({ name, build });
    const left =
      "problem" in plan || !plan.isKnown
        ? text.previewUnknown
        : plan.values.length || plan.remarks.length
          ? [
              ...(plan.values.length
                ? [
                    text.leavesBehind(
                      plan.values
                        .map(({ place, entries }) => text.inEntries(place, entries))
                        .join(", "),
                      day(plan.keptUntil.toISOString().slice(0, 10)),
                    ),
                  ]
                : []),
              ...plan.remarks,
            ].join(" ")
          : text.leavesNothing;
    await askAndRun(
      {
        kind: "publish",
        question: text.previewPutAsk(name),
        consequence: [
          text.previewPutWhy,
          ...(newerThanPreview
            ? [text.previewIsOlder(newerThanPreview.release, newerThanPreview.by ?? text.nobody)]
            : []),
          left,
        ].join(" "),
        confirm: text.previewPut,
      },
      async () => {
        await orSay(publishing.run)({ name, buildId });
      },
    );
  }

  const put: Action = {
    label: text.previewPut,
    isDisabled: working !== null || publishing.pending,
    onAction: ask,
  };
  return (
    <div className="grid gap-2">
      <NextStep title={text.preview} action={isLive ? undefined : put}>
        <TextLink link={<Outside href={address} />}>{new URL(address).host}</TextLink>
        <p className="mt-1">
          {isLive && `${text.previewLive} `}
          {text.previewWhy(momentInside(until.getTime()))}
        </p>
      </NextStep>
      <div>
        <Button
          label={text.previewEnd}
          about={text.preview}
          variant="quiet"
          asks={{
            kind: "stop",
            question: text.previewEndAsk,
            consequence: text.previewEndWhy,
            confirm: text.previewEnd,
          }}
          onAction={async () => {
            await orSay(stopping.run)({ name });
          }}
        />
      </div>
    </div>
  );
}

function StartAgent() {
  const { name } = useSite();
  const { address } = useMe();
  const text = useWords(words);
  return (
    <Section title={text.agent} description={text.agentWhy}>
      <CopyText
        text={`npx pakshi login --project ${address}/sites/${name}`}
        label={text.copyCommand}
      />
      <p>{text.agentAccess}</p>
      <p className="text-muted-foreground">{text.ownerLater}</p>
    </Section>
  );
}

function Start() {
  const { name, isLead } = useSite();
  const text = useWords(words);
  return (
    <Section title={text.start} description={text.startWhy}>
      <ol className="grid max-w-xl grid-cols-[minmax(0,1fr)] gap-4">
        <li className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <p>{text.startLogin}</p>
          <LoginCommand label={text.copyCommand} />
        </li>
        <li className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <p>{text.startDeploy(name)}</p>
          <CopyText text="npx pakshi deploy" label={text.copyCommand} />
        </li>
      </ol>
      <p className="text-muted-foreground">{isLead ? text.startOwner : text.ownerLater}</p>
    </Section>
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
