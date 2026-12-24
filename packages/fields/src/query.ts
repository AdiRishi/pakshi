// Type aliases stay assignable to JSON, which interfaces are not.
export type Scalar = string | number | boolean;

export type Comparison = {
  readonly gt?: Scalar;
  readonly gte?: Scalar;
  readonly lt?: Scalar;
  readonly lte?: Scalar;
  readonly in?: readonly Scalar[];
  /** Text to find anywhere in a text field. Ignores case for the letters A to Z. */
  readonly contains?: string;
  /** Finds records without a value. Blank text and an empty list count as empty. */
  readonly empty?: true;
};

/** `null` finds records whose value was never set or was cleared. */
export type Filters = Readonly<Record<string, Scalar | null | Comparison>>;

export type OrderBy = Readonly<Record<string, "asc" | "desc">>;

/** Matches records that meet every condition. A select says yes or no for each option. */
export type When = Readonly<Record<string, Scalar | Readonly<Record<string, boolean>>>>;

export type UniqueRule =
  | readonly string[]
  /** Only covers records that match. */
  | { readonly fields: readonly string[]; readonly when: When };
