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
