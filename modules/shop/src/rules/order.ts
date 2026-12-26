/**
 * An order leaves in one parcel, whose state this is. Until that is on its way, all of it still has to be
 * sent.
 */
export const fulfilmentStates = ["unsent", "packed", "sent", "delivered"] as const;
