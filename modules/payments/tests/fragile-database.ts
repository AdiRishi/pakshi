import type { SiteStorage } from "@repo/module/runtime";
import { watched } from "@repo/testing/watched-storage";

/** What happens when a Worker is stopped: nothing after that moment runs. */
export class Life {
  /** Stops after this many writes and questions to the bank. */
  stopsAfter = Infinity;
  steps = 0;
  isOver = false;

  /** Throws once this Worker was stopped. */
  readonly check = () => {
    if (this.isOver) throw new Error("This Worker was stopped.");
  };
  /** Counts something that lasts. */
  readonly step = () => {
    this.steps += 1;
    if (this.steps === this.stopsAfter) this.isOver = true;
    this.check();
  };
  readonly start = () => {
    this.isOver = false;
    this.stopsAfter = Infinity;
  };
}

/** The real database, which a test can cut off after any single write. */
export const fragile = (real: SiteStorage, life: Life): SiteStorage =>
  watched(real, {
    before: life.check,
    after: ({ wrote }) => {
      if (wrote) life.step();
    },
  });
