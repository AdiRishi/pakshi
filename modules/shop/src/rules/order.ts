/**
 * How far an order is. `packed`: nothing has left, and what the buyer collects is ready, or staff took the
 * only parcel back. `part_sent`: a part has left, and the rest is still to be sent.
 */
export const fulfilmentStates = ["unsent", "packed", "part_sent", "sent", "delivered"] as const;

/** `delivered`: the buyer has it. So far that is one that they collected. */
export const parcelStates = ["packed", "sent", "delivered"] as const;
