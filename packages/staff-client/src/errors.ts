import type { Refusal } from "@repo/module/contract";

type Refused = typeof Refusal.Encoded;

/** The person can do something about it. The message is written for them. */
export class StaffRefusal extends Error {
  override readonly name = "StaffRefusal";
  /**
   * `signed_out`: show the sign-in page. `not_allowed`: their role doesn't have it. `second_step`:
   * they need an authenticator app, or a code from it if `fields` has "code".
   */
  readonly code: Refused["code"];
  /** The inputs that are wrong. */
  readonly fields: readonly string[];
  /** One for each mistake in what they filled in, to show beside the input. */
  readonly problems: NonNullable<Refused["problems"]>;

  constructor({ code, message, fields = [], problems = [] }: Refused) {
    super(message);
    this.code = code;
    this.fields = fields;
    this.problems = problems;
  }
}

/** Pakshi couldn't be reached, or something broke. Trying again may help. */
export class StaffCallFailed extends Error {
  override readonly name = "StaffCallFailed";
}
