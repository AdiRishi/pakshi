import type { SiteDefinition } from "@repo/definition";
import type * as Effect from "effect/Effect";

import type { AnyCalls } from "./calls/dispatch.ts";
import type { Migrations } from "./database/migrations.ts";
import type { Schedule } from "./jobs/schedules.ts";
import type { Refusal } from "./refusal.ts";

/**
 * One thing that Pakshi can do. The handlers of its calls and jobs are layers, which `apps/runtime`
 * joins. This says the rest: what the module keeps, and what others can ask it for.
 */
export interface Module<Services = never> {
  /** Permanent. Its migrations belong to this name. */
  readonly id: string;
  readonly migrations: Migrations;
  /** What the site can ask for. */
  readonly calls?: AnyCalls;
  /** What staff can ask for in Studio. */
  readonly staff?: AnyCalls;
  /** What the queue brings. */
  readonly jobs?: AnyCalls;
  /**
   * Makes the database fit a new definition, while the live release goes on. It may only add. It
   * refuses a definition that can't work, before anything changes.
   */
  readonly prepare?: (next: SiteDefinition) => Effect.Effect<void, Refusal, Services>;
  /** What it does by the clock, for this site. */
  readonly schedules?: (site: SiteDefinition) => readonly Schedule[];
  /** The settings that this site can't run without. */
  readonly settings?: (site: SiteDefinition) => readonly string[];
}
