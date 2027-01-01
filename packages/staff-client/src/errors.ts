import type { WireRefusal } from "@repo/definition/wire";

/** The person can do something about it. The message is written for them. */
export class StaffRefusal extends Error {
  override readonly name = "StaffRefusal";
  /**
   * `signed_out`: show the sign-in page. `not_allowed`: their role doesn't have it. `second_step`:
   * they need an authenticator app, or a code from it if `fields` has "code".
   */
  readonly code: WireRefusal["code"];
  /** The inputs that are wrong. */
  readonly fields: readonly string[];
  /** One for each mistake in what they filled in, to show beside the input. */
  readonly problems: NonNullable<WireRefusal["problems"]>;

  /** What it is about, such as the records that keep a person from being deleted. */
  readonly collection: string | undefined;

  /**
   * "saved": an earlier submission of the same decision was saved, and says something else. "none":
   * nothing of it was. `undefined`: nobody looked, so an earlier try without an answer may be there.
   */
  readonly earlier: WireRefusal["earlier"];

  constructor({ code, message, fields = [], problems = [], collection, earlier }: WireRefusal) {
    super(message);
    this.code = code;
    this.fields = fields;
    this.problems = problems;
    this.collection = collection;
    this.earlier = earlier;
  }
}

interface FailedOptions extends ErrorOptions {
  readonly request?: string | null;
}

/** Pakshi couldn't be reached, or something broke. A change may have taken effect, so check before trying again. */
export class StaffCallFailed extends Error {
  override readonly name = "StaffCallFailed";
  /** Finds the reason in the Runtime's log. `null` if the Runtime was never reached. */
  readonly request: string | null;

  constructor(message: string, { request = null, ...options }: FailedOptions = {}) {
    super(message, options);
    this.request = request;
  }
}

/** The reason to abort an upload with, to also throw away what has arrived of it. */
export class UploadCanceled extends Error {
  override readonly name = "UploadCanceled";

  constructor() {
    super("The upload was canceled.");
  }
}
