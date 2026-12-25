import type { New } from "../data/field-values.ts";
import type { Fields } from "../data/fields.ts";

type Duration = `${number} ${"minute" | "hour" | "day" | "week"}${"" | "s"}`;
export interface Step {
  /** Keeps the answer, so a finished step isn't done again. If the server stops halfway, it does run again, so make it safe to repeat. */
  do<T>(name: string, run: () => Promise<T>): Promise<T>;
  sleep(name: string, until: Duration | Date): Promise<void>;
}
export interface Workflow<I extends Fields> {
  /** The same `id` starts it only once. */
  start(input: New<I>, options: { id: string }): Promise<void>;
}
