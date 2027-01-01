import type { SyncKvStorage } from "@cloudflare/workers-types";
import type { Engine, FileCapacity, UsageOwner } from "@repo/cloud-projects";
import { day, dayOf, firstOfMonth, startOfDay } from "@repo/definition/time";
import type { FilePage } from "@repo/module/usage";

import type { Assignment } from "./ownership.ts";
import {
  allowanceStatus,
  type Book,
  type Count,
  type Store,
  warning,
} from "./search-allowances.ts";

export interface Bucket {
  projectId: string;
  previewId: string | null;
}

type File = {
  organizationId: string;
  declared: number;
  retained: number | null;
  started: number;
};

const blank = { used: 0, reserved: 0, refused: 0 };
const prefixOf = ({ projectId, previewId }: Bucket) =>
  "storage:bucket:" + projectId + "/" + (previewId ?? "") + "/";

export function storageBook(kv: Store, at: number): Book {
  const key = (scope: string) => "storage:count:" + scope;
  const read = (scope: string) => {
    const count = kv.get<Count>(key(scope)) ?? blank;
    if (!scope.startsWith("site:")) return count;
    const prefix = prefixOf({ projectId: scope.slice("site:".length), previewId: null });
    return kv.get(prefix + "ready") ? count : { ...count, pending: true };
  };
  return {
    kv,
    at,
    resource: "storage",
    previews: true,
    // Standing limits use a monthly warning digest. The counters never reset.
    until: startOfDay(firstOfMonth(dayOf(at, "UTC"), 1), "UTC"),
    read,
    write: (scope, count) => kv.put(key(scope), count),
    total: read("installation"),
  };
}

const refusalKey = ({ projectId, ownership }: UsageOwner, preview: boolean) =>
  `storage:refused:${projectId}:${ownership}:${preview ? "previews" : "live"}`;

export function siteStorage(kv: Store, at: number, owner: UsageOwner): FileCapacity[] {
  const status = allowanceStatus(storageBook(kv, at));
  return [false, true].map((preview) => {
    const counts = status.counts(owner, preview);
    const { remaining, limit, exception, limiting, warnings } = status.forSite(
      owner,
      counts,
      preview,
    );
    const { used, reserved } = counts.site;
    const measured = !counts.site.pending;
    return {
      preview,
      remaining,
      limit,
      exception,
      limiting,
      warnings,
      used: measured ? used : null,
      reserved: measured ? (reserved ?? 0) : null,
      refused: kv.get<number>(refusalKey(owner, preview)) ?? 0,
    };
  });
}

export function storageWarnings(
  kv: Store,
  at: number,
  owners: Map<string, Assignment>,
): Awaited<ReturnType<Engine["storageWarnings"]>> {
  const status = allowanceStatus(storageBook(kv, at));
  const previews = [];
  for (const { state, owner } of owners.values()) {
    if (state !== "active" || owner.since.getTime() > at) continue;
    const site = warning(status.counts(owner, true).site);
    if (site) previews.push({ owner, site });
  }
  return { ...status.warnings(owners), previews };
}

/** Each original is charged to the organization that reserved it, even after a transfer. */
export function fileLedger(kv: SyncKvStorage, bucket: Bucket, at: number) {
  const { projectId, previewId } = bucket;
  const preview = previewId !== null;
  const prefix = prefixOf(bucket);
  const files = prefix + "file:";
  const revision = () => kv.get<number>(prefix + "revision") ?? 0;
  const book = storageBook(kv, at);
  const site = (preview ? "previews:" : "site:") + projectId;
  const assignment = kv.get<Assignment>(projectId);
  const owner =
    assignment?.state === "active" &&
    assignment.owner.since.getTime() <= at &&
    !kv.get(prefix + "closed")
      ? assignment.owner
      : null;
  const totals = () => kv.get<typeof blank>(prefix + "totals") ?? blank;
  function adjust(organizationId: string, used: number, reserved: number, refused = 0) {
    const update = (count: Count = blank) => ({
      used: count.used + used,
      reserved: (count.reserved ?? 0) + reserved,
      refused: count.refused + refused,
    });
    for (const scope of [site, "organization:" + organizationId, "installation"])
      book.write(scope, update(book.read(scope)));
    kv.put(prefix + "totals", update(totals()));
  }
  function replace(id: string, previous: File | undefined, next: File | undefined) {
    const organization = previous ?? next;
    if (!organization) return;
    const held = (file?: File) => (file?.retained === null ? file.declared : 0);
    adjust(
      organization.organizationId,
      (next?.retained ?? 0) - (previous?.retained ?? 0),
      held(next) - held(previous),
    );
    if (next) kv.put(files + id, next);
    else kv.delete(files + id);
    kv.put(prefix + "revision", revision() + 1);
  }
  function release(ids: readonly string[]) {
    for (const id of ids) replace(id, kv.get<File>(files + id), undefined);
  }
  return {
    owner,
    revision,
    totals,
    reserve(id: string, bytes: number) {
      if (!owner) return "unavailable" as const;
      if (!Number.isSafeInteger(bytes) || bytes <= 0) return "conflict" as const;
      if (!kv.get(prefix + "ready")) return "inventory" as const;
      const previous = kv.get<File>(files + id);
      if (previous)
        return previous.declared === bytes && previous.retained === null
          ? ("reserved" as const)
          : ("conflict" as const);
      const { remaining } = allowanceStatus(book).counts(owner, preview);
      if (remaining !== null && bytes > remaining) {
        adjust(owner.organizationId, 0, 0, 1);
        const key = refusalKey(owner, preview);
        kv.put(key, (kv.get<number>(key) ?? 0) + 1);
        return "full" as const;
      }
      replace(id, undefined, {
        organizationId: owner.organizationId,
        declared: bytes,
        retained: null,
        started: at,
      });
      return "reserved" as const;
    },
    retain(id: string, bytes: number) {
      const previous = kv.get<File>(files + id);
      if (!previous || previous.retained === bytes) return;
      if (
        !Number.isSafeInteger(bytes) ||
        bytes <= 0 ||
        bytes > (previous.retained ?? previous.declared)
      )
        throw new Error("The stored size does not match the reservation.");
      replace(id, previous, { ...previous, retained: bytes });
    },
    release,
    reconcile(page: FilePage) {
      if (!owner || page.revision !== revision()) return null;
      const seen = new Map(page.files.map(({ id, bytes }) => [id, bytes]));
      const known = Array.from(
        kv.list<File>({
          prefix: files,
          startAfter: files + page.after,
          ...(page.through !== null && { end: files + page.through + "\0" }),
        }),
      );
      for (const [key, previous] of known) {
        const id = key.slice(files.length);
        const bytes = seen.get(id);
        seen.delete(id);
        // R2 expires abandoned multipart uploads after seven days. An absent object alone
        // cannot distinguish one with parts still in flight from a failed start.
        if (bytes === undefined) {
          if (previous.retained !== null || previous.started + 7 * day <= at)
            replace(id, previous, undefined);
        } else if (previous.retained !== bytes)
          replace(id, previous, { ...previous, retained: bytes });
      }
      for (const [id, bytes] of seen)
        replace(id, undefined, {
          organizationId: owner.organizationId,
          declared: bytes,
          retained: bytes,
          started: at,
        });
      if (page.through === null) kv.put(prefix + "ready", true);
      return revision();
    },
    close() {
      kv.put(prefix + "closed", true);
      const ids = Array.from(kv.list({ prefix: files, limit: 100 }), ([key]) =>
        key.slice(files.length),
      );
      release(ids);
      return ids.length < 100;
    },
  };
}
