import type { Said } from "../texts/said.ts";

export const refusalCodes = [
  "invalid",
  "duplicate",
  "condition",
  "out_of_range",
  "full",
  "not_found",
  "in_use",
  "too_many",
  "cannot_pay",
  // These three never reach the site's code. The visitor goes to the page for it.
  "signed_out",
  "preview",
  "closed",
  // For staff, and for the site's code while it does what a button of theirs asks.
  "not_allowed",
  "second_step",
] as const;

/** What is wrong with one input, for whoever filled it in. */
export type WireProblem = {
  /** The field of the collection. */
  readonly field: string;
  /** The same field, or a place inside its list or blocks, such as "sections.2.title". */
  readonly path: string;
  /** The language of the draft that has the problem. */
  readonly language?: string;
  /** What people call that place, such as "Sections, 2, Title". */
  readonly label: string;
  /** A sentence to show beside the input, such as "Please fill this in." */
  readonly message: string;
  /** The same before it is in any language. */
  readonly says?: Said;
  /** For whoever wrote the site's code or the file, such as "title is required." */
  readonly wrong?: string;
};

export interface WireRefusal {
  readonly _tag: "Refusal";
  readonly code: (typeof refusalCodes)[number];
  /** For whoever wrote the site's code. */
  readonly message: string;
  /** For people, who read it in their language. They see `message` only if this is missing. */
  readonly says?: Said;
  /** What the developer can change so that it doesn't happen. */
  readonly fix?: string;
  readonly collection?: string;
  /** The `name` of the rule in `capacity` that is full. */
  readonly rule?: string;
  readonly fields?: readonly string[];
  /**
   * What the Runtime has recorded under the key of this decision. "saved": an earlier submission with
   * other content was saved, and this one wasn't. "none": nothing was. It is missing if nobody looked,
   * such as before a permission was checked, so it says nothing about an earlier submission then.
   */
  readonly earlier?: "saved" | "none";
  /** One for each mistake in what somebody filled in. */
  readonly problems?: readonly WireProblem[];
}
