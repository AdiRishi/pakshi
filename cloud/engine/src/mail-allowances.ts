import {
  codesADay,
  emailMeters,
  type EmailMeter,
  type EmailWindows,
  type Limits,
} from "@repo/cloud-contract/limits";
import type { Engine, SearchPolicy, SiteMail, UsageOwner } from "@repo/cloud-projects";
import { addDays, day, dayOf, startOfDay } from "@repo/definition/time";

import type { Assignment } from "./ownership.ts";
import {
  allowanceStatus,
  tighter,
  type Book,
  type Count,
  type Store,
} from "./search-allowances.ts";

const resourceOf = (meter: EmailMeter) => "mail:" + meter;
const policyKey = (meter: EmailMeter) => resourceOf(meter) + ":current";
export const mailReady = (kv: Store) => !!kv.get(policyKey("notice"));

/** Older consoles saved one notice allowance and allowed twice as many letters. */
export function initializeMail(kv: Store, { forAll, sites }: Limits, at: number) {
  if (mailReady(kv)) return;
  for (const { name, projectId } of sites) {
    const key = "mail:name:" + name;
    if (!kv.get(key)) kv.put(key, projectId);
    kv.put(pendingWindows(projectId), at + day);
  }
  for (const meter of emailMeters) {
    const factor = meter === "letter" ? 2 : 1;
    const inherits = meter === "letter" || meter === "notice";
    kv.put<SearchPolicy>(policyKey(meter), {
      installation: null,
      organization: null,
      site: inherits ? forAll * factor : meter === "code" ? codesADay : null,
      exceptions: inherits
        ? sites.flatMap(({ projectId, emailsADay }) =>
            emailsADay === null
              ? []
              : [
                  {
                    projectId,
                    limit: emailsADay * factor,
                    expires: null,
                  },
                ],
          )
        : [],
    });
  }
}

/** Only the three existing site windows run for 24 hours after the first attempt. */
export function mailDay(kv: Store, at: number, meter: EmailMeter, preview = false): Book {
  const resource = resourceOf(meter);
  const until = startOfDay(addDays(dayOf(at, "UTC"), 1), "UTC");
  const key = (scope: string) =>
    resource + ":" + (preview && scope.startsWith("site:") ? "previews:" : "") + scope;
  const read = (scope: string) => {
    const count = kv.get<Count>(key(scope));
    if (count?.until && count.until > at) return count;
    if (!preview && meter !== "recipients" && scope.startsWith("site:")) {
      const pending = kv.get<number>(pendingWindows(scope.slice("site:".length)));
      if (pending && pending > at) return { used: 0, refused: 0, pending: true };
    }
    return undefined;
  };
  function write(scope: string, count: Count, first = false) {
    const end = first && meter !== "recipients" ? at + day : (count.until ?? until);
    kv.put(key(scope), { ...count, until: end });
  }
  return { kv, at, resource, until, read, write, total: read("installation") };
}

export function mailReview(kv: Store, at: number, meter: EmailMeter): Book {
  const book = mailDay(kv, at, meter);
  if (meter !== "notice" && meter !== "letter") return book;
  const combined = allowanceStatus(mailDay(kv, at, "recipients"));
  return { ...book, combined: (owner) => combined.counts(owner).remaining };
}

export const pendingWindows = (id: string) => "mail:pending:" + id;

export function importWindows(kv: Store, at: number, id: string, windows: EmailWindows) {
  if (!kv.get(pendingWindows(id))) return;
  for (const meter of ["notice", "letter", "code"] as const) {
    const count = windows[meter];
    if (count && count.until > at) {
      kv.put<Count>(resourceOf(meter) + ":site:" + id, {
        used: count.amount,
        refused: 0,
        until: count.until,
      });
    }
  }
  kv.put(pendingWindows(id), 0);
}

function pool(kv: Store, at: number, meter: EmailMeter, owner: UsageOwner, preview: boolean) {
  const book = mailDay(kv, at, meter, preview);
  const status = allowanceStatus(book);
  const counts = status.counts(owner);
  const { site } = counts;
  const view = status.forSite(owner, counts);
  const until = site.until ?? book.until;
  const previousOwner = owner.ownership > 0 && until - day < owner.since.getTime();
  return {
    view: {
      ...view,
      meter,
      ...(site.pending && { pending: true }),
      used: previousOwner || site.pending ? null : site.used,
      refused: previousOwner || site.pending ? null : site.refused,
      until,
    },
    start: (blocked: boolean) => status.start(owner, blocked, counts),
    changes: [until, book.until, view.exception?.expires],
  };
}

function decision(kv: Store, at: number, owner: UsageOwner, meter: EmailMeter, preview: boolean) {
  const own = pool(kv, at, meter, owner, preview);
  const combined =
    meter === "notice" || meter === "letter" ? pool(kv, at, "recipients", owner, preview) : null;
  const pools = combined ? [own, combined] : [own];
  const blocked = pools.some(({ view }) => view.remaining === 0);
  if (!blocked) return { own, combined, blocked, roomAt: null };

  // An exception can expire before or after the shared counters reset.
  const changes = new Set(
    pools.flatMap((item) => item.changes).filter((time): time is number => time != null),
  );
  const roomAt =
    [...changes]
      .sort((a, b) => a - b)
      .find((time) =>
        pools.every(
          ({ view }) =>
            allowanceStatus(mailDay(kv, time, view.meter, preview)).counts(owner).remaining !== 0,
        ),
      ) ?? null;
  return { own, combined, blocked, roomAt };
}

export function admitMail(
  kv: Store,
  at: number,
  owner: UsageOwner,
  meter: EmailMeter,
  preview: boolean,
) {
  const { own, combined, blocked, roomAt } = decision(kv, at, owner, meter, preview);
  own.start(blocked);
  combined?.start(blocked);
  return blocked ? ({ kind: "wait", roomAt } as const) : null;
}

export function siteMail(kv: Store, at: number, owner: UsageOwner): SiteMail[] {
  if (!mailReady(kv)) return [];
  return emailMeters.map((meter) => {
    const { own, combined, roomAt } = decision(kv, at, owner, meter, false);
    const { view } = own;
    const shared = combined && tighter(view.remaining, combined.view.remaining);
    return {
      ...view,
      roomAt,
      ...(shared && {
        remaining: combined.view.remaining,
        limiting: combined.view.limiting,
        combined: true,
      }),
    };
  });
}

export function mailWarnings(
  kv: Store,
  at: number,
  owners: Map<string, Assignment>,
): Awaited<ReturnType<Engine["mailWarnings"]>> {
  if (!mailReady(kv)) return [];
  return emailMeters.flatMap((meter) => {
    const book = mailDay(kv, at, meter);
    const status = allowanceStatus(book);
    const snapshot = status.warnings(owners);
    const groups = new Map<number, (typeof snapshot.sites)[number][]>();
    const daily = [];
    for (const reading of snapshot.sites) {
      const until = reading.site && status.counts(reading.owner).site.until;
      if (until && until !== snapshot.until) {
        const group = groups.get(until) ?? [];
        group.push({ ...reading, organization: null });
        groups.set(until, group);
        if (reading.organization || snapshot.installation) daily.push({ ...reading, site: null });
      } else daily.push(reading);
    }
    return [
      { ...snapshot, meter, sites: daily },
      ...Array.from(groups, ([until, sites]) => ({ until, sites, installation: null, meter })),
    ];
  });
}
