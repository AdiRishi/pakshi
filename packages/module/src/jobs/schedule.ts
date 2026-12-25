export interface Schedule {
  /** Names this schedule and no other. */
  readonly name: string;
  /** The job that it starts. */
  readonly job: string;
  readonly payload: object;
  readonly cron: string;
  readonly timeZone: string;
}
