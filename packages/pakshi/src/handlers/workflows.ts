import type { New, Fields } from "@repo/module/site";

/** Such as "3 days" or "1 hour". */
export type Duration = `${number} ${"minute" | "hour" | "day" | "week"}${"" | "s"}`;
/**
 * After an upgrade or rollback, a workflow can resume on the new code. Pakshi stops it if the input
 * definition changed. Keep the step names and their results compatible while runs are open, or
 * register the new workflow under another name. Code outside a step can run more than once.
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
