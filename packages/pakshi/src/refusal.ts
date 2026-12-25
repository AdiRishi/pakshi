import type { WireRefusal } from "@repo/definition/wire";

export type RefusalCode =
  /** A value breaks a rule of its field. `fields` says which. */
  | "invalid"
  /** A `unique` rule already has a record with these values, or someone is paying for one. */
  | "duplicate"
  /** `if` didn't match, usually because someone else was first. */
  | "condition"
  /** A number would pass its `min` or `max`. */
  | "out_of_range"
  /** The collection's `capacity` is reached. */
  | "full"
  | "not_found"
  /** Something else still points at it. */
  | "in_use"
  /** From `site.rateLimit`, and from an email with `secret` that can't be sent just now. */
  | "too_many"
  /** Only in a button: whoever pressed it may not do this in Studio either. */
  | "not_allowed"
  /** Only in a button: whoever pressed it has to sign in with a code from their phone first. */
  | "second_step"
  /** The site is online, and nobody can pay yet. `pakshi deploy` says which keys are missing. */
  | "cannot_pay";

/** An error that a visitor or a colleague caused. Nothing was saved. */
export interface Refusal<C extends RefusalCode = RefusalCode> extends Error {
  readonly code: C;
  /** What to do about it, for you and not for the visitor. */
  readonly fix: string;
  /** The collection that refused, which is useful after `site.batch`. */
  readonly collection: string | null;
  /** The `name` of the rule in `capacity` that is full, if you gave it one. */
  readonly rule: string | null;
  /** What is wrong, by field. Empty when no field is to blame. */
  readonly fields: { readonly [name: string]: string };
}

/** What the Runtime says when it refuses, or the site's own code in the same words. */
type Said = Omit<WireRefusal, "_tag">;

/**
 * It is made from one answer and keeps all of it as its `cause`. So `new RefusalError(error.cause)`
 * is the same refusal again, wherever the answer was kept in between.
 */
export class RefusalError extends Error implements Refusal {
  override readonly name = "Refusal";
  readonly code: RefusalCode;
  readonly fix: string;
  readonly collection: string | null;
  readonly rule: string | null;
  readonly fields: { readonly [name: string]: string };
  override readonly cause: WireRefusal;

  constructor(said: Said) {
    super(said.message);
    const { code, fix = "", collection = null, rule = null } = said;
    // SAFETY: The Runtime has these codes. One from a newer version is still text that code can compare.
    this.code = code as RefusalCode;
    this.fix = fix;
    this.collection = collection;
    this.rule = rule;
    this.fields = byField(said);
    this.cause = { _tag: "Refusal", ...said };
  }
}

/** What is wrong with one field, found before the Runtime was asked. */
export const problemWith = (field: string, message: string) => ({
  field,
  path: field,
  label: field,
  message,
});

const byField = ({ message, fields = [], problems = [] }: Said) =>
  Object.fromEntries([
    ...fields.map((name) => [name, message]),
    ...[...Map.groupBy(problems, ({ field }) => field)].map(([name, all]) => [
      name,
      all
        .map(({ path, label, message: what }) => (path === name ? what : `${label}: ${what}`))
        .join(" "),
    ]),
  ]);

/** By name, because a site can end up with two copies of this package. */
export const isRefusal = (error: unknown): error is RefusalError =>
  error instanceof Error && error.name === "Refusal";

/**
 * Tells a refusal from a fault, in a `catch`. Name the codes that you handle, and throw everything
 * else again.
 */
export function refused<const C extends RefusalCode>(
  error: unknown,
  ...codes: [C, ...C[]]
): error is Refusal<C> {
  return isRefusal(error) && codes.some((code) => error.code === code);
}
