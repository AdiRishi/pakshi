import type { Refusal } from "@repo/runtime/contract";

type Refused = typeof Refusal.Encoded;

/** The person can do something about it. The message is written for them. */
export class StaffRefusal extends Error {
  override readonly name = "StaffRefusal";
  /**
   * `signed_out`: show the sign-in page. `not_allowed`: their role doesn't have it. `second_step`:
   * they need an authenticator app, or to sign in with a code.
   */
  readonly code: Refused["code"];
  /** The inputs that are wrong. */
  readonly fields: readonly string[];

  constructor({ code, message, fields = [] }: Refused) {
    super(message);
    this.code = code;
    this.fields = fields;
  }
}

/** Pakshi couldn't be reached, or something broke. Trying again may help. */
export class StaffCallFailed extends Error {
  override readonly name = "StaffCallFailed";
}
