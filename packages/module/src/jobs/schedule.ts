import type { Json } from "@repo/definition/wire";

export interface Schedule {
  /** Names this schedule and no other. */
  readonly name: string;
  /** The job that it starts. */
  readonly job: string;
  readonly payload: Json;
  readonly cron: string;
  readonly timeZone: string;
}

/**
 * For what only has to happen some day, such as forgetting what has ended. All of it shares one
 * minute of the night, so that a site that nobody visits wakes up once. What has a moment of its own
 * is no schedule: save a job for that moment.
 */
export const nightly = (
  { _tag: job }: { readonly _tag: string },
  { timeZone }: { readonly timeZone: string },
): Schedule => ({ name: job, job, payload: {}, cron: "20 3 * * *", timeZone });
