import type { SearchPolicy, SiteAudio, UsageOwner } from "@repo/cloud-projects";
import { addDays, dayOf, startOfDay } from "@repo/definition/time";

import { allowanceStatus, type Book, type Count, type Store } from "./search-allowances.ts";

const resource = "transcription";
const initial: SearchPolicy = {
  site: 36_000,
  organization: null,
  installation: null,
  exceptions: [],
};

export function audioDay(kv: Store, at: number): Book {
  const date = dayOf(at, "UTC");
  const until = startOfDay(addDays(date, 1), "UTC");
  const key = (scope: string) => resource + ":" + scope;
  const read = (scope: string) => {
    const count = kv.get<Count>(key(scope));
    return count?.until === until ? count : undefined;
  };
  const write = (scope: string, count: Count) => kv.put(key(scope), { ...count, until });
  return { kv, at, resource, initial, until, read, write, total: read("installation") };
}

export function admitAudio(kv: Store, at: number, owner: UsageOwner, seconds: number) {
  const book = audioDay(kv, at);
  const status = allowanceStatus(book);
  const counts = status.counts(owner);
  if (status.start(owner, false, counts, seconds)) return null;
  const expires = status.forSite(owner, counts).exception?.expires;
  const changes = expires ? [book.until, expires].sort((a, b) => a - b) : [book.until];
  const roomAt =
    changes.find((time) => {
      const { remaining } = allowanceStatus(audioDay(kv, time)).counts(owner);
      return remaining === null || remaining >= seconds;
    }) ?? null;
  return { kind: "wait", roomAt } as const;
}

export function siteAudio(kv: Store, at: number, owner: UsageOwner): SiteAudio {
  const status = allowanceStatus(audioDay(kv, at));
  const counts = status.counts(owner);
  const previousOwner =
    owner.ownership > 0 && startOfDay(dayOf(at, "UTC"), "UTC") < owner.since.getTime();
  return {
    ...status.forSite(owner, counts),
    used: previousOwner ? null : counts.site.used,
    refused: previousOwner ? null : counts.site.refused,
  };
}
