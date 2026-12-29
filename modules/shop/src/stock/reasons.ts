/** `sold` covers sales outside this shop, such as a market stall. */
export const takenOut = ["damaged", "lost", "sold"] as const;

export const stockReasons = [
  /** Staff counted, also if the number was right. */
  "counted",
  "received",
  "transfer_in",
  "transfer_out",
  ...takenOut,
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
