/**
 * How far an order is. `packed`: nothing has left, and what the buyer collects is ready, or staff took the
 * only parcel back. `part_sent`: a part has left, and the rest is still to be sent. `stranded`: nothing is
 * left to send, and a parcel is back or lost, so that somebody has to decide.
 */
export const fulfilmentStates = [
  "unsent",
  "packed",
  "part_sent",
  "stranded",
  "sent",
  "delivered",
] as const;

/** What a courier can say about a parcel. `sent` takes an earlier report away. */
export const reports = ["sent", "refused", "delivered", "back", "lost"] as const;
/**
 * `refused`: the buyer didn't take it, and the courier may try again. `delivered`: the buyer has it, also
 * one that they collected. `back`: it is in the shop again. `lost`: nobody finds it.
 */
export const parcelStates = ["packed", ...reports] as const;
