import type { WireRefusal } from "@repo/definition";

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

interface Reason<C extends RefusalCode> {
  readonly code: C;
  readonly message: string;
  readonly fix?: string;
  readonly collection?: string | null;
  readonly rule?: string | null;
  /** The refusal as the Runtime sent it, with its words for staff. */
  readonly cause?: WireRefusal;
  readonly fields?: { readonly [name: string]: string };
}

export class RefusalError<C extends RefusalCode> extends Error implements Refusal<C> {
  override readonly name = "Refusal";
  readonly code: C;
  readonly fix: string;
  readonly collection: string | null;
  readonly rule: string | null;
  readonly fields: { readonly [name: string]: string };
  override readonly cause: WireRefusal | undefined;

  constructor(reason: Reason<C>) {
    const { code, message, fix = "", collection = null, rule = null, fields = {}, cause } = reason;
    super(message);
    this.cause = cause;
    this.code = code;
    this.fix = fix;
    this.collection = collection;
    this.rule = rule;
    this.fields = fields;
  }
}

/**
 * Tells a refusal from a fault, in a `catch`. Name the codes that you handle, and throw everything
 * else again.
 */
export function refused<const C extends RefusalCode>(
  error: unknown,
  ...codes: [C, ...C[]]
): error is Refusal<C> {
  // By name, because a site can end up with two copies of this package.
  return (
    error instanceof Error &&
    error.name === "Refusal" &&
    codes.some((code) => "code" in error && error.code === code)
  );
}
