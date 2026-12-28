/** Why staff take things off the shelf that nobody ordered here. `sold` is in another place, such as a market. */
export const takenOut = ["damaged", "lost", "sold"] as const;

/** Why a number changed. */
export const stockReasons = [
  /** Staff counted, also if the number was right. */
  "counted",
  "received",
  "transfer_in",
  "transfer_out",
  ...takenOut,
  /** An order was placed. */
  "ordered",
  /** They were left out of an order before they were sent. */
  "cancelled",
  /** A buyer sent them back, and they can be sold again. */
  "returned",
  /** A parcel came back or got lost, or somebody corrected that. */
  "parcel",
  /** Nobody counts it any more, and it never runs out. */
  "endless",
] as const;
export type StockReason = (typeof stockReasons)[number];
