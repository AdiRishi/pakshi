import type { DurableObjectStorage, SyncKvStorage } from "@cloudflare/workers-types";
import type {
  Engine,
  SearchChange,
  SearchEdit,
  SearchPolicy,
  SearchReport,
  SearchResult,
  SiteSearch,
  SearchWarning,
} from "@repo/cloud-projects";
import { dayOf, firstOfMonth, minute, startOfDay } from "@repo/definition/time";

import { type Assignment, ownerAt, sameOwnership } from "./ownership.ts";

type Arguments = Parameters<Engine["searchAllowances"]>;
type Site = Arguments[1][number];
export type Store = Pick<SyncKvStorage, "get" | "put">;
export type Count = {
  used: number;
  reserved?: number;
  refused: number;
  until?: number;
  pending?: boolean;
};
export type Book = {
  kv: Store;
  at: number;
  resource: string;
  initial?: SearchPolicy;
  until: number;
  read: (scope: string) => Count | undefined;
  write: (scope: string, count: Count, first?: boolean) => void;
  total: Count | undefined;
  previews?: boolean;
  combined?: (owner: Site) => number | null;
};

const empty = { used: 0, refused: 0 };
const observe: SearchPolicy = {
  installation: null,
  organization: null,
  site: null,
  exceptions: [],
};
const active = (policy: SearchPolicy, at: number): SearchPolicy => ({
  ...policy,
  exceptions: policy.exceptions.filter(({ expires }) => expires === null || expires > at),
});

type Applied = {
  revision: number;
  previous: SearchPolicy;
  history: SearchChange[];
};
type Review = {
  token: string;
  accountId: string;
  revision: number;
  reason: string;
  edit: SearchEdit;
  impact: string;
  expires: number;
};

const monthEnd = (month: string) => startOfDay(firstOfMonth(month, 1), "UTC");

export function searchMonth(kv: Store, at: number) {
  const month = firstOfMonth(dayOf(at, "UTC"));
  const key = (scope: string) => `search:${month}:${scope}`;
  const read = (scope: string) => kv.get<Count>(key(scope));
  const write = (scope: string, count: Count) => kv.put(key(scope), count);
  return {
    kv,
    at,
    resource: "search",
    until: monthEnd(month),
    month,
    read,
    write,
    total: read("installation"),
  };
}

/** Seed the first month after upgrade from the daily starts, including former owners. */
export function openSearchMonth(storage: DurableObjectStorage, installation: string, at: number) {
  const book = searchMonth(storage.kv, at);
  if (book.total) return book;
  const { month, write } = book;
  const rows = storage.sql.exec<{ project: string; organization: string; used: number }>(
    `SELECT project, organization, sum(quantity) AS used FROM pakshi_usage
     WHERE installation = ? AND producer = 'search' AND meter = 'search.remote'
       AND since >= ? AND since < ? GROUP BY project, organization`,
    installation,
    startOfDay(month, "UTC"),
    monthEnd(month),
  );
  let total = 0;
  const totals = new Map<string, number>();
  for (const { project, organization, used } of rows) {
    total += used;
    for (const scope of ["site:" + project, "organization:" + organization])
      totals.set(scope, (totals.get(scope) ?? 0) + used);
  }
  for (const [scope, used] of totals) write(scope, { used, refused: 0 });
  book.total = { used: total, refused: 0 };
  write("installation", book.total);
  return book;
}

export const tighter = (remaining: number | null, combined: number | null) =>
  combined !== null && (remaining === null || combined < remaining);

function counters({ read, write, until, total, combined, previews }: Book, policy: SearchPolicy) {
  function counter(count: Count = empty, limit: number | null) {
    return {
      ...count,
      limit,
      remaining: limit === null ? null : Math.max(0, limit - count.used - (count.reserved ?? 0)),
    };
  }
  const installation = counter(total, policy.installation);
  function forSite({ projectId, organizationId }: Site, preview = false) {
    const own = policy.exceptions.find((one) => one.projectId === projectId);
    const site = preview
      ? counter(read("previews:" + projectId), (own ? own.previews : policy.previews) ?? null)
      : counter(read("site:" + projectId), own ? own.limit : policy.site);
    const organization = counter(read("organization:" + organizationId), policy.organization);
    const limits = [site, organization, installation].flatMap(({ remaining }) =>
      remaining === null ? [] : [remaining],
    );
    return { projectId, site, organization, remaining: limits.length ? Math.min(...limits) : null };
  }
  return {
    installation,
    forSite,
    start(this: void, owner: Site, blocked = false, counts = forSite(owner), units = 1) {
      const { site, organization, remaining } = counts;
      const admitted = !blocked && (remaining === null || units <= remaining);
      const add = ({ used, refused, until }: Count) => ({
        used: used + (admitted ? units : 0),
        refused: refused + Number(!admitted),
        ...(until !== undefined && { until }),
      });
      write("site:" + owner.projectId, add(site), admitted && site.used === 0);
      write("organization:" + owner.organizationId, add(organization));
      write("installation", add(installation));
      return admitted;
    },
    report(sites: Arguments[1]): SearchReport {
      return {
        policy,
        until,
        installation,
        sites: sites.map((owner) => {
          const counts = forSite(owner);
          if (previews) {
            const pool = forSite(owner, true);
            return { ...counts, previews: { ...pool.site, remaining: pool.remaining } };
          }
          const shared = combined?.(owner) ?? null;
          return tighter(counts.remaining, shared)
            ? { ...counts, combined: true, remaining: shared }
            : counts;
        }),
      };
    },
  };
}

const policyOf = ({ kv, resource, initial = observe }: Book) =>
  kv.get<SearchPolicy>(resource + ":current") ?? initial;

export function warning({
  limit,
  used,
  reserved = 0,
}: Pick<SearchReport["installation"], "limit" | "used" | "reserved">): SearchWarning {
  if (limit === null) return null;
  if (limit === 0) return "paused";
  if (used + reserved >= limit) return "spent";
  return used + reserved >= limit - Math.floor(limit / 5) ? "near" : null;
}

export function allowanceStatus(book: Book) {
  const policy = active(policyOf(book), book.at);
  const { installation, forSite, start } = counters(book, policy);
  const { until } = book;
  const host = warning(installation);
  return {
    start,
    installation,
    counts: forSite,
    forSite(owner: Site, counts = forSite(owner), preview = false): SiteSearch {
      const { site, organization, remaining } = counts;
      const own = policy.exceptions.find((one) => one.projectId === owner.projectId);
      const scopes = { site, organization, installation };
      const order = ["site", "organization", "installation"] as const;
      return {
        remaining,
        limit: site.limit,
        until,
        exception: own
          ? { expires: own.expires, inherited: preview ? (policy.previews ?? null) : policy.site }
          : null,
        limiting: order.filter((key) => remaining !== null && scopes[key].remaining === remaining),
        warnings: { site: warning(site), organization: warning(organization), installation: host },
      };
    },
    warnings(
      assignments: Iterable<[string, Assignment]>,
    ): Awaited<ReturnType<Engine["searchWarnings"]>> {
      const sites = [];
      if (
        policy.installation === null &&
        policy.organization === null &&
        policy.site === null &&
        !policy.exceptions.length
      )
        return { until, installation: host, sites: [] };
      for (const [, assignment] of assignments) {
        const owner = ownerAt(assignment, book.at);
        if (!owner) continue;
        const counts = forSite(owner);
        const site = warning(counts.site);
        const organization = warning(counts.organization);
        if (site || organization || host) sites.push({ owner, site, organization });
      }
      return { until, installation: host, sites };
    },
  };
}

function proposed(
  state: Applied & { policy: SearchPolicy },
  edit: SearchEdit,
  sites: Arguments[1],
  at: number,
): SearchPolicy | null {
  const policy = active(state.policy, at);
  switch (edit.kind) {
    case "undo":
      return state.revision === 0 ? null : active(state.previous, at);
    case "defaults":
      return {
        site: edit.site,
        ...(edit.previews !== undefined && { previews: edit.previews }),
        organization: edit.organization,
        installation: edit.installation,
        exceptions: policy.exceptions,
      };
    case "inherit":
    case "exception": {
      const { projectId } = edit;
      if (!sites.some((site) => site.projectId === projectId)) return null;
      const exceptions = policy.exceptions.filter((one) => one.projectId !== projectId);
      if (edit.kind === "exception") {
        const { limit, expires } = edit;
        if (expires !== null && expires <= at) return null;
        exceptions.push({
          projectId,
          limit,
          expires,
          ...(edit.previews !== undefined && { previews: edit.previews }),
        });
      }
      return { ...policy, exceptions };
    }
  }
}

// New starts invalidate a review only when they change which sites lose capacity.
function impact(sites: Arguments[1], registered: readonly string[], report: SearchReport) {
  return JSON.stringify([
    sites,
    registered,
    report.until,
    report.policy,
    report.sites.filter((site) => site.site.pending).map((site) => site.projectId),
    report.sites.filter((site) => site.previews?.remaining === 0).map((site) => site.projectId),
    report.sites.filter((site) => site.remaining === 0).map((site) => site.projectId),
  ]);
}

export function manageAllowances(
  book: Book,
  assignments: Iterable<[string, Assignment]>,
  administrator: Arguments[0],
  sites: Arguments[1],
  request: Arguments[2],
): SearchResult {
  const { kv, at, resource } = book;
  const current = resource + ":current";
  const changes = resource + ":history";
  const receiptKey = (token: string) => resource + ":change:" + token;
  const { accountId, grant } = administrator;
  const stale = { kind: "stale" } as const;
  if (request.kind === "apply") {
    const receipt = kv.get<SearchChange & { grant: string }>(receiptKey(request.token));
    if (receipt)
      return receipt.accountId === accountId && receipt.grant === grant
        ? { kind: "applied", revision: receipt.revision }
        : stale;
  }

  // A project can exist before its first deployment. Every active host assignment must match.
  const inventory = new Map(sites.map((site) => [site.projectId, site]));
  const registered: string[] = [];
  for (const [id, assignment] of assignments) {
    if (assignment.state !== "active") continue;
    const site = inventory.get(id);
    if (!site || !sameOwnership(assignment.owner, site)) return stale;
    registered.push(id);
  }

  const state = {
    policy: policyOf(book),
    ...(kv.get<Applied>(changes) ?? { previous: observe, revision: 0, history: [] }),
  };
  const { revision, history } = state;
  const pending = resource + ":review:" + grant;
  switch (request.kind) {
    case "read":
      return {
        kind: "current",
        revision,
        history,
        ...counters(book, active(state.policy, at)).report(sites),
      };
    case "review": {
      if (request.revision !== revision) return stale;
      const { edit, reason } = request;
      if (
        (edit.kind === "defaults" || edit.kind === "exception") &&
        (edit.previews !== undefined) !== !!book.previews
      )
        return stale;
      const policy = proposed(state, edit, sites, at);
      if (!policy) return stale;
      const report = counters(book, policy).report(sites);
      const token = crypto.randomUUID();
      kv.put<Review>(pending, {
        token,
        accountId,
        revision,
        edit,
        reason,
        impact: impact(sites, registered, report),
        expires: at + 10 * minute,
      });
      return { kind: "review", revision, token, reason, ...report };
    }
    case "apply": {
      const review = kv.get<Review>(pending);
      if (
        !review ||
        review.token !== request.token ||
        review.accountId !== accountId ||
        review.revision !== revision ||
        review.expires <= at
      )
        return stale;
      const { edit, reason } = review;
      const policy = proposed(state, edit, sites, at);
      if (
        !policy ||
        review.impact !== impact(sites, registered, counters(book, policy).report(sites))
      )
        return stale;
      const change = { revision: revision + 1, accountId, edit, reason, at };
      kv.put(receiptKey(request.token), { ...change, grant });
      kv.put(current, policy);
      kv.put<Applied>(changes, {
        revision: change.revision,
        previous: state.policy,
        history: [change, ...history.slice(0, 9)],
      });
      return { kind: "applied", revision: change.revision };
    }
  }
}
