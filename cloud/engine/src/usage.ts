import type {
  Limits,
  MailService,
  WorkflowAdmission,
  WorkflowService,
} from "@repo/cloud-contract/limits";
import type { Engine, UsageChange, UsageOwner } from "@repo/cloud-projects";
import { minute } from "@repo/definition/time";
import { migrate } from "@repo/module/host";
import {
  type AudioService,
  Database,
  type Submission,
  type Verification,
} from "@repo/module/runtime";
import {
  measurements,
  type Meter,
  readHostedUsageReport,
  readUsage,
  recordAudio,
  recordRequest,
  type ReportingObservation,
  recordReporting,
  usageModule,
} from "@repo/module/usage";
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { admitAudio, audioDay, siteAudio } from "./audio-allowances.ts";
import { billingReport } from "./billing.ts";
import type { Bindings } from "./bindings.ts";
import { dailyWarnings } from "./daily-warnings.ts";
import {
  admitMail,
  pendingWindows,
  importWindows,
  initializeMail,
  mailReview,
  mailReady,
  mailWarnings,
  siteMail,
} from "./mail-allowances.ts";
import { activeOwner, type Assignment, changeOwner } from "./ownership.ts";
import { manageAllowances, openSearchMonth, allowanceStatus } from "./search-allowances.ts";
import {
  admitWorkflow,
  endWorkflow,
  recentWarnings,
  siteWorkflows,
  workflowBook,
  workflowWarnings,
} from "./workflow-allowances.ts";

export class HostedWorkflows extends WorkerEntrypoint<Bindings> implements WorkflowService {
  async start(request: WorkflowAdmission) {
    return usageOf(this.env).startWorkflow(request);
  }

  async end(token: string) {
    await usageOf(this.env).endWorkflow(token);
  }
}

interface SearchProps {
  readonly projectId: string;
  readonly index: string;
}

export const usageOf = (env: Bindings) => env.USAGE.getByName("installation");

/** Only the production Runtime receives this service. The host binds the exact index of its upload. */
export class HostedSearch extends WorkerEntrypoint<Bindings, SearchProps> {
  async search(input: AiSearchSearchRequest, deadline: number) {
    return usageOf(this.env).search(this.ctx.props, input, deadline);
  }
}

/** Only Edge receives this binding. The message and provider result stay there. */
export class HostedMail extends WorkerEntrypoint<Bindings> implements MailService {
  async send(...args: Parameters<MailService["send"]>) {
    return usageOf(this.env).sendMail(...args);
  }
}

export class HostedAudio
  extends WorkerEntrypoint<Bindings, Pick<SearchProps, "projectId">>
  implements AudioService
{
  async submit(...args: Parameters<AudioService["submit"]>) {
    return usageOf(this.env).submitAudio(this.ctx.props.projectId, ...args);
  }
}

export class HostedReporting extends WorkerEntrypoint<
  Bindings,
  { projectId: string; previewId?: string }
> {
  async record(observations: readonly ReportingObservation[]) {
    const { projectId, previewId } = this.ctx.props;
    await usageOf(this.env).reporting(
      projectId,
      previewId ? observations.filter((row) => row.kind === "jobs") : observations,
      previewId ?? null,
    );
  }
}

const scopeOf = (installation: string, { projectId, organizationId, ownership }: UsageOwner) => ({
  installation,
  projectId,
  organizationId,
  ownership,
  previewId: null,
});

// Assignments use bare UUIDs. The pending: and search: keys include unrelated history.
const assignmentsIn = (storage: DurableObjectStorage) =>
  storage.kv.list<Assignment>({ start: "0", end: "g" });

export class InstallationUsage extends DurableObject<Bindings> {
  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    ctx.waitUntil(
      ctx.blockConcurrencyWhile(async () => {
        await Effect.runPromise(
          Effect.provide(migrate([usageModule], null), Database.layer(ctx.storage)),
        );
      }),
    );
  }

  updateUsageOwner(owner: UsageOwner, change: UsageChange) {
    const { kv, sql } = this.ctx.storage;
    const { projectId } = owner;
    const current = kv.get<Assignment>(projectId);
    const next = changeOwner(current, owner, change, Date.now());
    if (!next) return null;
    let after = owner.since.getTime();
    if (change.kind === "pause" || change.kind === "retire" || change.kind === "finish") {
      const [last] = sql
        .exec<{ until: number }>(
          `SELECT until FROM pakshi_usage WHERE installation = ? AND project = ? AND organization = ?
         AND ownership = ? ORDER BY until DESC LIMIT 1`,
          this.env.INSTALLATION.prefix,
          projectId,
          current?.owner.organizationId ?? owner.organizationId,
          current?.owner.ownership ?? owner.ownership,
        )
        .toArray();
      if (last) after = Math.max(after, last.until);
      if (
        change.kind === "finish" &&
        current?.owner.ownership !== owner.ownership &&
        after > owner.since.getTime()
      )
        return null;
    }
    if (
      change.kind === "finish" &&
      current?.state === "paused" &&
      current.owner.ownership !== owner.ownership
    ) {
      kv.put("prior:" + projectId, current.owner);
    }
    if (
      (change.kind === "register" || change.kind === "check") &&
      change.name &&
      next.state === "active"
    ) {
      const key = "mail:name:" + change.name;
      const registered = kv.get<string>(key);
      if (registered && registered !== projectId) return null;
      kv.put(key, projectId);
    }
    kv.put(projectId, next);
    const key = "pending:" + projectId;
    if (next.state === "paused")
      kv.put(key, { projectId, version: next.move.version, at: next.move.at });
    else if (current?.state === "paused") kv.delete(key);
    return next.state === "disputed" ? null : after;
  }

  suspendUnassigned(projectId: string) {
    const { kv } = this.ctx.storage;
    const current = kv.get<Assignment>(projectId);
    if (current?.state === "active")
      kv.put(projectId, { state: "disputed", owner: current.owner } satisfies Assignment);
  }

  pausedTransfers() {
    const before = Date.now() - minute;
    const moves = this.ctx.storage.kv.list<{ projectId: string; version: string; at: number }>({
      prefix: "pending:",
    });
    return Array.from(moves, ([, move]) => move).filter(({ at }) => at <= before);
  }

  async workflowAllowances(
    ...[meter, administrator, sites, request, authorize]: Parameters<Engine["workflowAllowances"]>
  ) {
    if (!(await authorize())) return { kind: "stale" } as const;
    const { storage } = this.ctx;
    const book = workflowBook(storage.kv, Date.now(), meter);
    return storage.transactionSync(() =>
      manageAllowances(book, assignmentsIn(storage), administrator, sites, request),
    );
  }

  workflowWarnings() {
    const { storage } = this.ctx;
    const at = Date.now();
    return workflowWarnings(
      storage.kv,
      at,
      new Map(assignmentsIn(storage)),
      recentWarnings(storage.kv, at),
    );
  }

  startWorkflow(request: WorkflowAdmission): Awaited<ReturnType<WorkflowService["start"]>> {
    const { storage } = this.ctx;
    const { kv, sql } = storage;
    const at = Date.now();
    return storage.transactionSync(() => {
      const id =
        request.previewId === null
          ? kv.get<string>("mail:name:" + request.project)
          : request.project;
      const assignment = id && kv.get<Assignment>(id);
      if (!assignment || assignment.state !== "active" || at < assignment.owner.since.getTime())
        return "unavailable";
      const { owner } = assignment;
      const decision = admitWorkflow(kv, at, owner, request);
      if (decision === "start")
        recordRequest(request.restart ? "workflow.restarted" : "workflow.started", sql, at, {
          scope: { ...scopeOf(this.env.INSTALLATION.prefix, owner), previewId: request.previewId },
          since: owner.since.getTime(),
        });
      return decision;
    });
  }

  endWorkflow(token: string) {
    const { storage } = this.ctx;
    storage.transactionSync(() => endWorkflow(storage.kv, Date.now(), token));
  }

  initializeMail(limits: Limits) {
    const { storage } = this.ctx;
    storage.transactionSync(() => initializeMail(storage.kv, limits, Date.now()));
  }

  async mailAllowances(
    ...[meter, administrator, sites, request, authorize]: Parameters<Engine["mailAllowances"]>
  ) {
    if (!(await authorize())) return { kind: "stale" } as const;
    const { storage } = this.ctx;
    const at = Date.now();
    return storage.transactionSync(() => {
      if (!mailReady(storage.kv)) return { kind: "stale" } as const;
      return manageAllowances(
        mailReview(storage.kv, at, meter),
        assignmentsIn(storage),
        administrator,
        sites,
        request,
      );
    });
  }

  mailWarnings() {
    const { storage } = this.ctx;
    return mailWarnings(storage.kv, Date.now(), new Map(assignmentsIn(storage)));
  }

  async sendMail(
    ...[{ project, previewId, purpose }, previous, send]: Parameters<MailService["send"]>
  ): ReturnType<MailService["send"]> {
    const { storage } = this.ctx;
    const { kv, sql } = storage;
    const projectId = kv.get<string>("mail:name:" + project);
    const unavailable = { kind: "unavailable" } as const;
    if (!projectId || !mailReady(kv)) return unavailable;
    const windows =
      previewId === null && kv.get(pendingWindows(projectId)) ? await previous() : null;
    const at = Date.now();
    const decision = storage.transactionSync(() => {
      const assignment = kv.get<Assignment>(projectId);
      if (assignment?.state !== "active" || at < assignment.owner.since.getTime())
        return unavailable;
      const { owner } = assignment;
      if (windows) importWindows(kv, at, projectId, windows);
      const wait = admitMail(kv, at, owner, purpose, previewId !== null);
      if (wait) return wait;
      const source = {
        scope: { ...scopeOf(this.env.INSTALLATION.prefix, owner), previewId },
        since: owner.since.getTime(),
      };
      recordRequest("email.attempted", sql, at, source);
      return { kind: "start", source } as const;
    });
    if (decision.kind !== "start") return decision;
    await send();
    // Acceptance belongs to this attempt even if a transfer finished while the provider was busy.
    try {
      recordRequest("email.accepted", sql, at, decision.source);
    } catch {
      console.warn("Could not record provider acceptance.");
    }
    return { kind: "sent" };
  }

  async submitAudio(
    projectId: string,
    ...[seconds, deadline, start]: Parameters<AudioService["submit"]>
  ): ReturnType<AudioService["submit"]> {
    const { storage } = this.ctx;
    const at = Date.now();
    const wait = storage.transactionSync(() => {
      const assignment = storage.kv.get<Assignment>(projectId);
      if (
        assignment?.state !== "active" ||
        at < assignment.owner.since.getTime() ||
        !(at < deadline) ||
        !Number.isSafeInteger(seconds) ||
        seconds <= 0
      )
        return { kind: "unavailable" } as const;
      const { owner } = assignment;
      const deferred = admitAudio(storage.kv, at, owner, seconds);
      if (deferred) return deferred;
      recordAudio(storage.sql, at, seconds, {
        scope: scopeOf(this.env.INSTALLATION.prefix, owner),
        since: owner.since.getTime(),
      });
      return null;
    });
    if (wait) return wait;
    await start();
    return { kind: "started" };
  }

  async audioAllowances(
    ...[administrator, sites, request, authorize]: Parameters<Engine["audioAllowances"]>
  ) {
    if (!(await authorize())) return { kind: "stale" } as const;
    const { storage } = this.ctx;
    return storage.transactionSync(() =>
      manageAllowances(
        audioDay(storage.kv, Date.now()),
        assignmentsIn(storage),
        administrator,
        sites,
        request,
      ),
    );
  }

  audioWarnings() {
    const { storage } = this.ctx;
    return dailyWarnings(audioDay(storage.kv, Date.now()), assignmentsIn(storage));
  }

  async searchAllowances(
    ...[administrator, sites, request, authorize]: Parameters<Engine["searchAllowances"]>
  ) {
    if (!(await authorize())) return { kind: "stale" } as const;
    const { storage } = this.ctx;
    const at = Date.now();
    return storage.transactionSync(() => {
      const month = openSearchMonth(storage, this.env.INSTALLATION.prefix, at);
      const assignments = assignmentsIn(storage);
      return manageAllowances(month, assignments, administrator, sites, request);
    });
  }

  submission(
    projectId: string,
    previewId: string | null,
    operation: Submission,
    outcome: Verification,
  ) {
    const { kv, sql } = this.ctx.storage;
    const assignment = kv.get<Assignment>(projectId);
    const at = Date.now();
    if (assignment?.state !== "active" || at < assignment.owner.since.getTime()) return;
    recordRequest(`turnstile.${operation}.${outcome}`, sql, at, {
      scope: { ...scopeOf(this.env.INSTALLATION.prefix, assignment.owner), previewId },
      since: assignment.owner.since.getTime(),
    });
  }

  async search({ projectId, index }: SearchProps, input: AiSearchSearchRequest, deadline: number) {
    const { storage } = this.ctx;
    const installation = this.env.INSTALLATION.prefix;
    const at = Date.now();
    const instance = storage.transactionSync(() => {
      const assignment = storage.kv.get<Assignment>(projectId);
      if (
        assignment?.state !== "active" ||
        at < assignment.owner.since.getTime() ||
        !(at < deadline)
      )
        return null;
      const { owner } = assignment;
      const month = openSearchMonth(storage, installation, at);
      if (!allowanceStatus(month).start(owner)) return null;
      const indexInstance = this.env.INDEXES.get(index);
      recordRequest("search.remote", storage.sql, at, {
        scope: scopeOf(installation, owner),
        since: owner.since.getTime(),
      });
      return indexInstance;
    });
    // Start once, outside the transaction. A lost reply remains charged to this owner.
    return instance ? instance.search(input) : null;
  }

  searchWarnings() {
    const { storage } = this.ctx;
    const at = Date.now();
    return storage.transactionSync(() => {
      const month = openSearchMonth(storage, this.env.INSTALLATION.prefix, at);
      return allowanceStatus(month).warnings(assignmentsIn(storage));
    });
  }

  async readBilling(days: number, refresh: boolean) {
    const { storage } = this.ctx;
    return Effect.runPromise(
      Effect.provide(billingReport(storage, this.env, days, refresh), Database.layer(storage)),
    );
  }

  reporting(
    projectId: string,
    observations: readonly ReportingObservation[],
    previewId: string | null = null,
  ) {
    const { kv, sql } = this.ctx.storage;
    const assignment = kv.get<Assignment>(projectId);
    if (assignment?.state !== "active") return;
    const { owner } = assignment;
    const start = owner.since.getTime();
    const later = observations.filter(({ at }) => at >= start);
    const record = (who: UsageOwner, rows: readonly ReportingObservation[]) =>
      recordReporting(sql, rows, {
        scope: { ...scopeOf(this.env.INSTALLATION.prefix, who), previewId },
        since: who.since.getTime(),
      });
    this.ctx.storage.transactionSync(() => {
      record(owner, later);
      if (later.length !== observations.length) {
        const prior = kv.get<UsageOwner>("prior:" + projectId);
        if (prior)
          record(
            prior,
            observations.filter(({ at }) => at >= prior.since.getTime() && at < start),
          );
      }
    });
  }

  async readSiteUsage(owners: readonly UsageOwner[], days: number) {
    const { storage } = this.ctx;
    const installation = this.env.INSTALLATION.prefix;
    const reports = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const options = {
        now,
        days,
        currency: "USD",
        freshSince: now - Duration.toMillis(Duration.hours(1)),
      };
      const readings = storage.transactionSync(() => {
        const status = allowanceStatus(openSearchMonth(storage, installation, now));
        return owners
          .filter((owner) => activeOwner(storage.kv.get<Assignment>(owner.projectId), owner))
          .map((owner) => ({
            owner,
            search: status.forSite(owner),
            audio: siteAudio(storage.kv, now, owner),
            mail: siteMail(storage.kv, now, owner),
            workflows: siteWorkflows(storage.kv, now, owner),
          }));
      });
      const results = [];
      for (const { owner, search, mail, audio, workflows } of readings) {
        const report = yield* readHostedUsageReport(options, {
          scope: scopeOf(installation, owner),
          since: owner.since.getTime(),
        });
        const previewChecks = storage.sql
          .exec<{ previewId: string; meter: Meter; total: number }>(
            `SELECT preview AS previewId, meter, sum(quantity) AS total FROM pakshi_usage
             WHERE installation = ? AND project = ? AND organization = ? AND ownership = ?
               AND preview != '' AND producer IN ('turnstile', 'workflows', 'runtime') AND since >= ? AND since < ?
             GROUP BY preview, meter ORDER BY preview, meter`,
            installation,
            owner.projectId,
            owner.organizationId,
            owner.ownership,
            Math.max(owner.since.getTime(), report.latestCompleted.since),
            report.today.until,
          )
          .toArray()
          .map((row) => ({ ...row, label: measurements[row.meter].label }));
        results.push({
          projectId: owner.projectId,
          report,
          search,
          mail,
          audio,
          workflows,
          previewChecks,
        });
      }
      return results;
    });
    return Effect.runPromise(Effect.provide(reports, Database.layer(storage)));
  }

  async searchUsage(owner: UsageOwner, since: number, until: number) {
    const scope = scopeOf(this.env.INSTALLATION.prefix, owner);
    return Effect.runPromise(
      Effect.provide(
        readUsage("search.remote", [
          { scope, producer: "search", since: Math.max(since, owner.since.getTime()), until },
        ]),
        Database.layer(this.ctx.storage),
      ),
    );
  }
}
