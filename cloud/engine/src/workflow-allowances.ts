import type { SyncKvStorage } from "@cloudflare/workers-types";
import {
  countsOpen,
  workflowMeters,
  type WorkflowAdmission,
  type WorkflowMeter,
  type WorkflowService,
} from "@repo/cloud-contract/limits";
import type { Engine, SiteWorkflow, UsageOwner } from "@repo/cloud-projects";
import { dayOf, firstOfMonth, hour, minute, startOfDay } from "@repo/definition/time";

import { activeOwner, type Assignment } from "./ownership.ts";
import { allowanceStatus, type Book, type Count, type Store } from "./search-allowances.ts";

type Snapshot = Awaited<ReturnType<Engine["workflowWarnings"]>>[number];
type Slot = { owner: UsageOwner; meter: WorkflowMeter };
const slot = (token: string) => "workflow:slot:" + token;
const warningPrefix = "workflow:warning:";

export function workflowBook(kv: Store, at: number, meter: WorkflowMeter): Book {
  const resource = "workflow:" + meter;
  const open = countsOpen(meter);
  const until = open ? 0 : at - (at % minute) + minute;
  const key = (scope: string) => resource + ":" + scope;
  const read = (scope: string) => {
    const count = kv.get<Count>(key(scope));
    return open || (count?.until && count.until > at) ? count : undefined;
  };
  const write = (scope: string, count: Count) =>
    kv.put(key(scope), { ...count, until: count.until ?? until });
  return {
    kv,
    at,
    resource,
    until,
    read,
    write,
    total: read("installation"),
    initial: { site: open ? 2_000 : 300, organization: null, installation: null, exceptions: [] },
  };
}

export function siteWorkflows(kv: Store, at: number, owner: UsageOwner): SiteWorkflow[] {
  return workflowMeters.map((meter) => {
    const status = allowanceStatus(workflowBook(kv, at, meter));
    const counts = status.counts(owner);
    const view = status.forSite(owner, counts);
    const { site } = counts;
    const until = site.until ?? view.until;
    const prior =
      owner.ownership > 0 && (countsOpen(meter) || until - minute < owner.since.getTime());
    return {
      ...view,
      meter,
      until,
      used: prior ? null : site.used,
      refused: prior ? null : site.refused,
    };
  });
}

// Open runs and pauses have no reset. Group their notifications by calendar month.
const digestEnd = (at: number) => startOfDay(firstOfMonth(dayOf(at, "UTC"), 1), "UTC");

function remember(book: Book, meter: WorkflowMeter, owner: UsageOwner) {
  const fresh = workflowBook(book.kv, book.at, meter);
  const status = allowanceStatus(fresh);
  const reading = status.warnings([[owner.projectId, { state: "active", owner }]]);
  if (!reading.sites.length) return;
  const until = reading.until || digestEnd(book.at);
  const key = warningPrefix + until + ":" + meter + ":" + owner.projectId;
  const previous = book.kv.get<Snapshot>(key);
  const [old] = previous?.sites ?? [];
  const peak = (earlier: Snapshot["installation"], level: Snapshot["installation"]) =>
    earlier === "spent" ? earlier : (level ?? earlier);
  const sites = reading.sites.map((row) =>
    old && activeOwner({ state: "active", owner }, old.owner)
      ? {
          owner,
          site: peak(old.site, row.site),
          organization: peak(old.organization, row.organization),
        }
      : row,
  );
  const installation = peak(previous?.installation ?? null, reading.installation);
  book.kv.put<Snapshot>(key, { meter, until, sites, installation });
}

export function workflowWarnings(
  kv: Store,
  at: number,
  owners: Map<string, Assignment>,
  recent: Iterable<Snapshot>,
): Snapshot[] {
  const groups = new Map<string, Snapshot>();
  for (const reading of recent) {
    const sites = reading.sites.filter(({ owner }) =>
      activeOwner(owners.get(owner.projectId), owner),
    );
    if (!sites.length) continue;
    const key = reading.meter + ":" + reading.until;
    const known = groups.get(key);
    groups.set(key, {
      ...reading,
      sites: [...(known?.sites ?? []), ...sites],
      installation:
        known?.installation === "spent"
          ? "spent"
          : (reading.installation ?? known?.installation ?? null),
    });
  }
  const current: Snapshot[] = [];
  for (const meter of workflowMeters) {
    const book = workflowBook(kv, at, meter);
    const snapshot = allowanceStatus(book).warnings(owners);
    if (!snapshot.sites.length && !snapshot.installation) continue;
    for (const standing of [true, false]) {
      const keep = (level: Snapshot["installation"]) =>
        (countsOpen(meter) || level === "paused") === standing ? level : null;
      const installation = keep(snapshot.installation);
      const sites = snapshot.sites
        .map(({ owner, site, organization }) => ({
          owner,
          site: keep(site),
          organization: keep(organization),
        }))
        .filter((row) => installation || row.site || row.organization);
      if (sites.length || installation)
        current.push({
          meter,
          until: standing ? digestEnd(at) : snapshot.until,
          installation,
          sites,
        });
    }
  }
  return [...groups.values(), ...current];
}

export function recentWarnings(kv: SyncKvStorage, at: number) {
  const kept: Snapshot[] = [];
  for (const [key, snapshot] of kv.list<Snapshot>({ prefix: warningPrefix })) {
    if (snapshot.until + 3 * hour <= at) kv.delete(key);
    else kept.push(snapshot);
  }
  return kept;
}

export function admitWorkflow(
  kv: Store,
  at: number,
  owner: UsageOwner,
  { token, previewId, existing, previous }: WorkflowAdmission,
): Awaited<ReturnType<WorkflowService["start"]>> {
  if (kv.get(slot(token))) return "unavailable";
  const starts = previewId === null ? "starts" : "previewStarts";
  const open = previewId === null ? "open" : "previewOpen";
  const minuteBook = workflowBook(kv, at, starts);
  const runs = workflowBook(kv, at, open);
  const project = "site:" + owner.projectId;
  if (previous && previous.until > at && !minuteBook.read(project))
    minuteBook.write(project, { used: previous.amount, refused: 0, until: previous.until });
  const rate = allowanceStatus(minuteBook);
  const slots = allowanceStatus(runs);
  const counts = slots.counts(owner);
  // Runs opened before the host tracked shared capacity still occupy local places.
  if (
    counts.remaining === 0 ||
    (counts.site.remaining !== null && counts.site.remaining <= existing)
  ) {
    slots.start(owner, true);
    return "full";
  }
  const started = rate.start(owner);
  if (!started) return "wait";
  slots.start(owner);
  remember(minuteBook, starts, owner);
  remember(runs, open, owner);
  kv.put<Slot>(slot(token), { owner, meter: open });
  return "start";
}

export function endWorkflow(kv: SyncKvStorage, at: number, token: string) {
  const entry = kv.get<Slot>(slot(token));
  if (!entry) return;
  const { owner, meter } = entry;
  const { read, write } = workflowBook(kv, at, meter);
  for (const scope of [
    "site:" + owner.projectId,
    "organization:" + owner.organizationId,
    "installation",
  ]) {
    const count = read(scope);
    if (count?.used) write(scope, { ...count, used: count.used - 1 });
  }
  kv.delete(slot(token));
}
