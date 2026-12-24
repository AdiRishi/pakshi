import type { Fields, Keys, ValueOf } from "@repo/fields/site";

type Comparable = "text" | "integer" | "number" | "boolean" | "date" | "money" | "select";

/** No value fits this, so TypeScript shows the message. */
export interface Problem<Message extends string> {
  readonly problem: Message;
}

/**
 * Only records that match every condition count. A select says yes or no for each option, so
 * an option added later must be decided too.
 */
export type When<F extends Fields> = {
  readonly [K in Keys<F, Comparable>]?: F[K] extends { required: true }
    ? F[K] extends { type: "select"; options: readonly (infer Option extends string)[] }
      ? Readonly<Record<Option, boolean>>
      : ValueOf<F[K]>
    : Problem<"Make this field required. The condition would miss a record without a value.">;
};
