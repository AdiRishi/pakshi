import type { SyncKvStorage } from "@cloudflare/workers-types";
import { type Engine, openEngine, type OwnRuntime } from "@repo/cloud-projects";
import type { serveFakeCloud } from "@repo/cloud-projects/testing";
import { bindingsOver } from "@repo/cloud-projects/testing/bindings";
import { minute } from "@repo/definition/time";
import { usageWindows } from "@repo/module/usage";
import type * as Clock from "effect/Clock";

import { audioDay, siteAudio } from "../src/audio-allowances.ts";
import { dailyWarnings } from "../src/daily-warnings.ts";
import { guard } from "../src/door.ts";
import { initializeMail, mailReview, mailWarnings, siteMail } from "../src/mail-allowances.ts";
import { activeOwner, type Assignment, changeOwner } from "../src/ownership.ts";
import { manageAllowances, searchMonth, allowanceStatus } from "../src/search-allowances.ts";
import { storageBook, storageWarnings, siteStorage } from "../src/storage-allowances.ts";
import { siteWorkflows, workflowBook, workflowWarnings } from "../src/workflow-allowances.ts";

type Settings = Awaited<ReturnType<typeof serveFakeCloud>>["engine"] & {
  readonly clock?: Clock.Clock;
};

const plain = new Set([Object.prototype, Array.prototype, null]);
const travelling = [Date, Uint8Array, Request, Response, ReadableStream];

/** Throws for something that Cloudflare doesn't pass on to another Worker. */
function checkTravels<Value>(value: Value, path: string) {
  if (!(value instanceof Object) || value instanceof Function) return;
  if (travelling.some((kind) => value instanceof kind)) return;
  if (!plain.has(Object.getPrototypeOf(value)))
    throw new Error(
      `${path} can't go to another Worker, because it is a ${value.constructor.name}.`,
    );
  for (const [name, inner] of Object.entries(value)) checkTravels(inner, `${path}.${name}`);
}

/**
 * The engine for a Cloud site in a test. It is in the same Worker, has the bindings of the pretend
 * account, which `passOn` has to lead to, and takes and gives only what a real one could.
 */
export function standIn({ version, ...settings }: Settings, runtime?: OwnRuntime): Engine {
  const bindings = bindingsOver((input, init) => fetch(input, init));
  const { findUpload, ...engine } = openEngine({
    ...settings,
    ...bindings,
    // The account has it already, so nobody asks for its files.
    runtime: runtime ?? (async () => new TextEncoder().encode(version)),
  });
  const owners = new Map<string, Assignment>();
  const now = () => settings.clock?.currentTimeMillisUnsafe() ?? Date.now();
  const records = new Map<string, string>();
  const store: Pick<SyncKvStorage, "get" | "put"> = {
    get(key) {
      const value = records.get(key);
      return value === undefined ? undefined : JSON.parse(value);
    },
    put(key, value) {
      records.set(key, JSON.stringify(value));
    },
  };
  const methods: Engine = {
    async initializeMail(limits) {
      initializeMail(store, limits, now());
    },
    async workflowWarnings() {
      return workflowWarnings(store, now(), owners, []);
    },
    async workflowAllowances(meter, administrator, sites, request, authorize) {
      if (!(await authorize())) return { kind: "stale" };
      return manageAllowances(
        workflowBook(store, now(), meter),
        owners,
        administrator,
        sites,
        request,
      );
    },
    async mailWarnings() {
      return mailWarnings(store, now(), owners);
    },
    async mailAllowances(meter, administrator, sites, request, authorize) {
      if (!(await authorize())) return { kind: "stale" };
      return manageAllowances(
        mailReview(store, now(), meter),
        owners,
        administrator,
        sites,
        request,
      );
    },
    async audioWarnings() {
      return dailyWarnings(audioDay(store, now()), owners);
    },
    async audioAllowances(administrator, sites, request, authorize) {
      if (!(await authorize())) return { kind: "stale" };
      return manageAllowances(audioDay(store, now()), owners, administrator, sites, request);
    },
    async storageWarnings() {
      return storageWarnings(store, now(), owners);
    },
    async storageAllowances(administrator, sites, request, authorize) {
      if (!(await authorize())) return { kind: "stale" };
      return manageAllowances(storageBook(store, now()), owners, administrator, sites, request);
    },
    async searchAllowances(administrator, sites, request, authorize) {
      if (!(await authorize())) return { kind: "stale" };
      return manageAllowances(searchMonth(store, now()), owners, administrator, sites, request);
    },
    ...engine,
    async updateUsageOwner(owner, change) {
      const next = changeOwner(owners.get(owner.projectId), owner, change, now());
      if (!next) return null;
      owners.set(owner.projectId, next);
      return next.state === "disputed" ? null : owner.since.getTime();
    },
    async suspendUnassigned(projectId) {
      const current = owners.get(projectId);
      if (current?.state === "active")
        owners.set(projectId, { state: "disputed", owner: current.owner });
    },
    async searchWarnings() {
      return allowanceStatus(searchMonth(store, now())).warnings(owners);
    },
    async readBilling() {
      return null;
    },
    async readSiteUsage(requested, days) {
      const at = now();
      const search = allowanceStatus(searchMonth(store, at));
      const { today, latestCompleted, previousCompleted } = usageWindows(at, days);
      return requested
        .filter((owner) => activeOwner(owners.get(owner.projectId), owner))
        .map((owner) => ({
          projectId: owner.projectId,
          search: search.forSite(owner),
          audio: siteAudio(store, at, owner),
          mail: siteMail(store, at, owner),
          workflows: siteWorkflows(store, at, owner),
          storage: siteStorage(store, at, owner),
          previewChecks: [],
          previewStorage: [],
          report: {
            currency: "USD",
            restoredAt: null,
            meters: [],
            today: { ...today, subtotal: null },
            latestCompleted: { ...latestCompleted, subtotal: null },
            previousCompleted: { ...previousCompleted, subtotal: null },
          },
        }));
    },
    async pausedTransfers() {
      const before = now() - minute;
      return [...owners].flatMap(([projectId, assignment]) =>
        assignment.state === "paused" && assignment.move.at <= before
          ? [{ projectId, version: assignment.move.version }]
          : [],
      );
    },
    // `src/uploads.ts` needs a stream that only a Worker has, and it has tests of its own.
    uploadFile: async (project, build, { hash, body }) => {
      const found = await findUpload(project, build, hash);
      if (found.status !== "done") return found;
      const bytes = new Uint8Array(await new Response(body).arrayBuffer());
      await bindings.builds.put(found.key, bytes, { sha256: hash });
      return { status: "done" };
    },
  };
  return new Proxy(guard(methods), {
    get(target, name, receiver) {
      const method = Reflect.get(target, name, receiver);
      if (!(method instanceof Function)) return method;
      return async (...args: readonly unknown[]) => {
        checkTravels(args, `What ${String(name)} gets`);
        const answer = await method(...args);
        checkTravels(answer, `What ${String(name)} gives`);
        return answer;
      };
    },
  });
}
