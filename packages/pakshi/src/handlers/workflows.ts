import { isOptional, type Fields as FieldDefinitions } from "@repo/definition";
import type { New, Fields, Value, ValueObject } from "@repo/module/site";

import { isObject } from "../page/loosen.ts";
import { RefusalError } from "../refusal.ts";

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
   * then it starts the workflow again. A selection outside the current options or count limits
   * throws an `invalid` refusal before the run starts. Pakshi Cloud can queue a start until
   * capacity is available. Check time-sensitive conditions when the workflow runs.
   */
  start(input: New<I>, options: { id: string }): Promise<void>;
}

/** Runs can already be waiting with null for an omitted list or block field. */
export function workflowInput(
  fields: FieldDefinitions,
  input: ValueObject,
  path: string,
): ValueObject {
  const result = { ...input };
  for (const [key, field] of Object.entries(fields)) {
    const value = input[key];
    const nested = `${path}.${key}`;
    if (value == null && isOptional(field)) {
      result[key] = field.kind === "list" || field.kind === "blocks" ? [] : null;
    } else if (field.kind === "group") {
      if (!isObject(value)) return incompatible(nested);
      result[key] = workflowInput(field.fields, value, nested);
    } else if (field.kind === "list" || field.kind === "blocks") {
      if (!Array.isArray(value)) return incompatible(nested);
      result[key] = value.map((item: Value) => {
        if (!isObject(item) || typeof item.id !== "string") return incompatible(nested);
        const inside =
          field.kind === "list"
            ? field.fields
            : typeof item.type === "string" && field.types[item.type];
        if (!inside) return incompatible(nested);
        return workflowInput(inside, item, nested);
      });
    }
  }
  return result;
}

function incompatible(path: string): never {
  throw new RefusalError({
    code: "condition",
    message: `The saved workflow input does not match ${path}.`,
  });
}
