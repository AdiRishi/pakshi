import { Disclosure, Mark, TextLink, type Tone } from "@repo/ui";
import { useState } from "react";

import type { openInstallation } from "../../pages/installation";
import { sayTrouble } from "../../projects/trouble";
import { useWords } from "../../words";
import { useSiteLink } from "../frame/frame";
import { words as siteWords } from "../site/words";
import { words } from "./words";

export type Version = Awaited<ReturnType<typeof openInstallation>>["versions"][number];
type Site = Version["sites"][number];

/** Rolling back a rollout resolves skips for sites back on the default. A failed trial still needs attention. */
export function missedIn({ wasForAll, sites }: Version, versions: readonly Version[]) {
  const others = wasForAll ? (versions.find((one) => one.isForAll)?.sites ?? []) : [];
  return sites.filter(
    ({ name, status }) =>
      status === "reverted" ||
      (status === "skipped" && !others.some((other) => other.name === name)),
  );
}

const groups = [
  ["reverted", "bad"],
  ["skipped", "waiting"],
  ["waiting", "neutral"],
  ["updated", "good"],
] as const satisfies readonly (readonly [Site["status"], Tone])[];

/** How far each site is with a version, with what needs somebody first. */
export function Outcomes({
  version,
  missed,
}: {
  readonly version: Version;
  readonly missed: readonly Site[];
}) {
  const text = useWords(words);
  if (!version.sites.length) return null;
  return (
    <ul
      aria-label={text.sitesFor(version.name)}
      className="border-border divide-border divide-y border-t"
    >
      {groups.map(([status, tone]) => {
        const sites = version.sites.filter((site) => site.status === status);
        const troubled = sites.filter(({ trouble }) => trouble !== null);
        return (
          sites.length > 0 && (
            <Group
              key={status}
              title={text.outcomes[status]}
              target={version.name}
              tone={troubled.length ? "neutral" : tone}
              sites={[...troubled, ...sites.filter(({ trouble }) => trouble === null)]}
              stuck={troubled.length}
              needsLook={troubled.length > 0 || missed.some((site) => site.status === status)}
            />
          )
        );
      })}
    </ul>
  );
}

function Group({
  title,
  target,
  tone,
  sites,
  stuck,
  needsLook,
}: {
  readonly title: string;
  readonly target: string;
  readonly tone: Tone;
  readonly sites: readonly Site[];
  readonly stuck: number;
  readonly needsLook: boolean;
}) {
  const text = useWords(words);
  const [chosen, setChosen] = useState<boolean>();
  return (
    <li className="py-2 last:pb-0">
      <Disclosure
        title={title}
        summary={sites.map(({ name }) => name).join(", ")}
        isOpen={chosen ?? needsLook}
        onOpenChange={setChosen}
        end={
          <span className="flex flex-wrap justify-end gap-x-4">
            {stuck > 0 && <Mark tone="bad">{text.stuckSites(stuck)}</Mark>}
            <Mark tone={tone}>{text.sites(sites.length)}</Mark>
          </span>
        }
      >
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 ps-6 pt-1">
          {sites.map((site) => (
            <Outcome key={site.name} site={site} target={target} />
          ))}
        </ul>
      </Disclosure>
    </li>
  );
}

function Outcome({ site, target }: { readonly site: Site; readonly target: string }) {
  const { name, current, reason } = site;
  const text = useWords(words);
  const troubles = useWords(siteWords);
  const link = useSiteLink()(name);
  const trouble = site.trouble === null ? null : sayTrouble(site.trouble, troubles);
  return (
    <li className="wrap-anywhere">
      <div className="flex flex-wrap items-center gap-x-4">
        <p className="font-medium">{link ? <TextLink link={link}>{name}</TextLink> : name}</p>
        {trouble !== null && <Mark tone="bad">{text.stuck}</Mark>}
      </div>
      <p className="text-muted-foreground">
        {text.currentAndTarget(current ?? text.notRecorded, target)}
      </p>
      {trouble !== null && <p className="mt-1 max-w-prose text-pretty">{trouble}</p>}
      {reason !== null && reason !== trouble && (
        <p className="mt-1 max-w-prose text-pretty">{reason}</p>
      )}
    </li>
  );
}
