import type { SiteDefinition, UnusedValues } from "@repo/definition";
import type { Said } from "@repo/definition/texts";
import type * as Effect from "effect/Effect";
import type * as HttpRouter from "effect/http/HttpRouter";
import type * as Layer from "effect/Layer";
import type { Statement } from "effect/sql/Statement";

import type { ReadThing } from "./activity/thing.ts";
import type { ExplainJob, FindAttention, FindWaiting } from "./attention/attention.ts";
import type { BackupRules } from "./backup.ts";
import type { Call } from "./calls/call.ts";
import type { AnyCalls } from "./calls/dispatch.ts";
import type { MigrationsOf } from "./database/migrations.ts";
import type { ShownEmail } from "./emails/kind.ts";
import type { Finds } from "./finding/finder.ts";
import type { JobWith } from "./jobs/jobs.ts";
import type { Schedule } from "./jobs/schedule.ts";
import type { Choose } from "./lists/choosing.ts";
import type { HookAnswer } from "./operations/hook.ts";
import type { RetryJob, Work } from "./operations/job.ts";
import type { RunnableOperation } from "./operations/run.ts";
import type { Refusal } from "./refusal.ts";

/** Addresses of the site that a module answers, as `pageRoutes` or `HttpRouter` make them. */
export type Pages<Services, RequestCall = Call> = Layer.Layer<
  never,
  never,
  HttpRouter.HttpRouter | HttpRouter.Request<"Requires", RequestCall> | Services
>;

/**
 * What a module keeps, what other modules can ask it for and which handlers the Runtime runs.
 */
export interface Module<Services = never> extends MigrationsOf {
  /** What `defineModule` makes of its contract and the handlers. */
  readonly operations?: readonly RunnableOperation<Services>[];
  /** Its work for later, made with `doing`. */
  readonly work?: readonly Work<Services, RetryJob>[];
  /** What it does when another module tells of something, made with `answerTo`. */
  readonly answers?: readonly HookAnswer<Services>[];
  /** What visitors open on the site's own address, under `/pakshi/`. */
  readonly pages?: Pages<Services>;
  /** Those that a build has too that only staff look at. Without it, none, because it can't save. */
  readonly pagesInPreview?: Pages<Services>;
  /**
   * The name of its texts for staff, if it isn't `<id>.staff`. For each operation that leaves a line in
   * the activity log they have a sentence, `did.<operation>`.
   */
  readonly texts?: `${string}.staff`;
  /** Finds what its operations are about, for the activity log, by the name in `thing`. */
  readonly things?: { readonly [name: string]: ReadThing<Services> };
  /** What the site can ask for, in a module that has no contract with operations yet. */
  readonly calls?: AnyCalls;
  /** The same for staff in Studio. */
  readonly staff?: AnyCalls;
  /** The same for its jobs. */
  readonly jobs?: AnyCalls;
  /**
   * Makes the database fit a new definition, while the live release goes on. It may only add. It
   * refuses a definition that can't work, before anything changes.
   */
  readonly prepare?: (next: SiteDefinition) => Effect.Effect<void, Refusal, Services>;
  /** Finds what was saved for the live release and is of no use to the next one. */
  readonly leavesBehind?: (
    live: SiteDefinition,
    next: SiteDefinition,
  ) => Effect.Effect<readonly UnusedValues[], never, Services>;
  /** What else somebody should know before the next one goes online, each as a sentence. */
  readonly remarks?: (
    live: SiteDefinition,
    next: SiteDefinition,
  ) => Effect.Effect<readonly string[], never, Services>;
  /**
   * What happens in the transaction that switches to a release, also to an earlier one, for what must
   * be true from its first moment. A refusal cancels the switch and all changes in this transaction.
   * `whenLive` is for the rest. Nobody gets an answer meanwhile, so it does only what is different
   * from `before`, the release that was live until now.
   */
  readonly goesLive?: (
    site: SiteDefinition,
    before: SiteDefinition | undefined,
  ) => Effect.Effect<readonly Statement<object>[], Refusal, Services | Call>;
  /**
   * Makes what is outside of Pakshi fit the live release, such as the settings of a payment provider.
   * It runs as a job each time a release goes live, so staff see it when it fails, and it is tried
   * again. It can run more than once for a release.
   */
  readonly whenLive?: (
    site: SiteDefinition,
  ) => Effect.Effect<void, Refusal | RetryJob, Services | Call>;
  /** What it does by the clock, for this site. */
  readonly schedules?: (site: SiteDefinition) => readonly Schedule[];
  /** What staff can look for in it, such as its people. */
  readonly finds?: Finds<Services>;
  /**
   * The lists in which staff can choose many at once, and of which the team can keep views. By the
   * name of the operation, such as "records.list".
   */
  readonly chooses?: { readonly [list: string]: Choose<Services> };
  /** Count only the items the caller may work on. Set `directory` for counts under a staff assignment. */
  readonly waits?: FindWaiting<Services>;
  /**
   * What staff should see when they open Studio. Set `directory` for items selected under the
   * caller's assignments. These stay in Studio. For other problems, `kind` groups email reminders.
   */
  readonly attention?: FindAttention<Services>;
  /** Failures reported through `Jobs.giveUp` that have no handler and cannot be retried. */
  readonly failures?: readonly JobWith<unknown>[];
  /** Its jobs whose failures stay until staff start or dismiss them. Others are forgotten after 30 days. */
  readonly keepsFailures?: readonly { readonly _tag: string }[];
  /** Tells staff what one of its jobs didn't do. Without it, staff with `settings.edit` see a generic failure. */
  readonly explainJob?: ExplainJob;
  /** Group jobs that failed for the same reason unless each needs a separate decision. */
  readonly explainMany?: {
    readonly [job: string]: {
      readonly title: (count: number) => Said;
      readonly separate: (reason: Said | null) => boolean;
    };
  };
  /** Every email that it sends, so that people can look at them and change their words. */
  readonly emails?: readonly ShownEmail<Services>[];
  /** What a backup has to know about its tables. Everything else in the database is copied. */
  readonly backup?: BackupRules;
}

/** What the handlers of a module need, or of all modules in a union of them. */
export type ServicesOf<One> = One extends Module<infer Services> ? Services : never;
