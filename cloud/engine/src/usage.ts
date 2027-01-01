import type { UsageChange, UsageOwner } from "@repo/cloud-projects";
import { minute } from "@repo/definition/time";
import { migrate } from "@repo/module/host";
import { Database } from "@repo/module/runtime";
import {
  readHostedUsageReport,
  readUsage,
  recordSearchStart,
  usageModule,
} from "@repo/module/usage";
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import type { Bindings } from "./bindings.ts";
import { activeOwner, type Assignment, changeOwner } from "./ownership.ts";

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

const scopeOf = (installation: string, { projectId, organizationId, ownership }: UsageOwner) => ({
  installation,
  projectId,
  organizationId,
  ownership,
  previewId: null,
});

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
         AND ownership = ? AND preview = '' AND producer = 'search' AND meter = 'search.remote'
         ORDER BY since DESC LIMIT 1`,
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

  async search({ projectId, index }: SearchProps, input: AiSearchSearchRequest, deadline: number) {
    const { kv, sql } = this.ctx.storage;
    const assignment = kv.get<Assignment>(projectId);
    const at = Date.now();
    if (assignment?.state !== "active" || at < assignment.owner.since.getTime() || !(at < deadline))
      return null;
    const { owner } = assignment;
    const instance = this.env.INDEXES.get(index);
    // No await between checking ownership, starting the page and recording it. A reply can outlive a move.
    recordSearchStart(sql, at, {
      scope: scopeOf(this.env.INSTALLATION.prefix, owner),
      since: owner.since.getTime(),
    });
    return instance.search(input);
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
      const results = [];
      for (const owner of owners) {
        const { projectId } = owner;
        if (!activeOwner(storage.kv.get<Assignment>(projectId), owner)) continue;
        const report = yield* readHostedUsageReport(options, {
          scope: scopeOf(installation, owner),
          since: owner.since.getTime(),
        });
        results.push({ projectId, report });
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
