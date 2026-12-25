import type { New } from "../data/field-values.ts";
import type { Fields } from "../data/fields.ts";

/** Such as "3 days" or "1 hour". */
export type Duration = `${number} ${"minute" | "hour" | "day" | "week"}${"" | "s"}`;
/**
 * A run that waits for more than a few minutes goes on with the code that is live when it wakes up,
 * after a deployment or a rollback too. `run` then starts from the top, and each finished step gives
 * its answer again, found by its name. So while runs are open, keep the names of their steps, and
 * what the answers hold. For other steps, add a workflow with a new name, and keep the old one until
 * its runs are done. What is outside of a step can run several times.
 */
export interface Step {
  /**
   * Keeps the answer, so a finished step isn't done again. If the server stops halfway, it does run
   * again, so make it safe to repeat. If it throws, it is tried again for almost six hours. Then the
   * run fails, and staff can start it again from this step. A refusal is thrown at once. The answer
   * can hold data such as dates and amounts, up to 1 MB, and no `Response`.
   */
  do<T>(name: string, run: () => Promise<T>): Promise<T>;
  sleep(name: string, until: Duration | Date): Promise<void>;
}
export interface Workflow<I extends Fields> {
  /**
   * The same `id` starts it only once. Any text works, such as an event's `eventId`, and another
   * workflow can use it too. It is forgotten some days after the run ended, 3 at the earliest, and
   * then it starts the workflow again.
   */
  start(input: New<I>, options: { id: string }): Promise<void>;
}
