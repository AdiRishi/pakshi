import type { SearchWarning, UsageOwner } from "@repo/cloud-projects";
import { day } from "@repo/definition/time";

import { type Assignment, ownerAt } from "./ownership.ts";
import { allowanceStatus, type Book, warning } from "./search-allowances.ts";

type Crossing = {
  at: number;
  until: number;
  level: NonNullable<SearchWarning>;
  ownership?: number;
};

const crossingsKey = (book: Book, scope: string) => book.resource + ":warnings:" + scope;

// Keep the last threshold of each window until the warning job has had a day to retry.
function recordCrossing(
  book: Book,
  scope: string,
  { used, limit }: { used: number; limit: number | null },
  until: number,
  units: number,
  ownership?: number,
) {
  const level = warning({ used: used + units, limit });
  if (!level || level === "paused" || level === warning({ used, limit })) return;
  const key = crossingsKey(book, scope);
  const saved = book.kv.get<Crossing[]>(key) ?? [];
  const recent = saved.filter((entry) => entry.until !== until && entry.until + day > book.at);
  book.kv.put(key, [...recent, { at: book.at, until, level, ownership }]);
}

function warningsFor(book: Book, scope: string, current: SearchWarning, until: number) {
  const saved = book.kv.get<Crossing[]>(crossingsKey(book, scope)) ?? [];
  const recent = saved.filter((entry) => entry.until <= book.at && book.at < entry.until + day);
  if (current) {
    const crossing = saved.find((entry) => entry.until === until && entry.level === current);
    recent.push(crossing ?? { at: book.at, until, level: current });
  }
  return recent;
}

export function dailyStatus(book: Book, owner: UsageOwner) {
  const status = allowanceStatus(book);
  const counts = status.counts(owner);
  return {
    counts,
    view: status.forSite(owner, counts),
    start(
      this: void,
      {
        units,
        blocked = false,
        siteUntil = book.until,
      }: {
        units: number;
        blocked?: boolean;
        siteUntil?: number | null;
      },
    ) {
      if (!status.start(owner, blocked, counts, units)) return false;
      if (siteUntil !== null)
        recordCrossing(
          book,
          "site:" + owner.projectId,
          counts.site,
          siteUntil,
          units,
          owner.ownership,
        );
      recordCrossing(
        book,
        "organization:" + owner.organizationId,
        counts.organization,
        book.until,
        units,
      );
      recordCrossing(book, "installation", status.installation, book.until, units);
      return true;
    },
  };
}

export function dailyWarnings(book: Book, owners: Iterable<[string, Assignment]>) {
  const { at } = book;
  const status = allowanceStatus(book);
  type Reading = { owner: UsageOwner; site: SearchWarning; organization: SearchWarning };
  type Group = { installation: SearchWarning; sites: Map<string, Reading> };
  const groups = new Map<number, Group>();
  function group(until: number) {
    const found = groups.get(until);
    if (found) return found;
    const created: Group = { installation: null, sites: new Map() };
    groups.set(until, created);
    return created;
  }

  const host = warningsFor(book, "installation", warning(status.installation), book.until);
  for (const entry of host) group(entry.until).installation = entry.level;
  for (const [, assignment] of owners) {
    const owner = ownerAt(assignment, at);
    if (!owner) continue;
    const { projectId, organizationId, ownership } = owner;
    const since = owner.since.getTime();
    const include = (entry: Crossing, scope?: "site" | "organization") => {
      if (entry.at < since || (entry.ownership !== undefined && entry.ownership !== ownership))
        return;
      const { sites } = group(entry.until);
      const reading = sites.get(projectId) ?? { owner, site: null, organization: null };
      if (scope) reading[scope] = entry.level;
      sites.set(projectId, reading);
    };
    const { site, organization } = status.counts(owner);
    for (const entry of host) include(entry);
    for (const entry of warningsFor(
      book,
      "site:" + projectId,
      warning(site),
      site.until ?? book.until,
    ))
      include(entry, "site");
    for (const entry of warningsFor(
      book,
      "organization:" + organizationId,
      warning(organization),
      book.until,
    ))
      include(entry, "organization");
  }
  return Array.from(groups, ([until, { installation, sites }]) => ({
    until,
    installation,
    sites: [...sites.values()],
  }));
}
