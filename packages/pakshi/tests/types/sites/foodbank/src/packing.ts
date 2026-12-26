import { type RecordOf, refused } from "pakshi";

import { site } from "./site";

export async function pack(parcel: RecordOf<typeof site.system.data.parcels>) {
  try {
    await site.system.batch((data) => {
      // If someone packed or changed the parcel since it was read, nothing below is saved either.
      data.parcels.update(
        parcel.id,
        { packed: true },
        { if: { version: parcel.version, packed: false } },
      );
      for (const { stockId, quantity } of parcel.items)
        data.lots.update(stockId, { left: { add: -quantity } });
      data.referrals.update(parcel.referralId, { status: "packed" });
    });
    return "Packed. The stock is up to date.";
  } catch (error) {
    if (refused(error, "condition"))
      return "Someone else packed or changed this parcel. Nothing was saved.";
    if (refused(error, "out_of_range"))
      return "There isn't enough stock for this parcel. Nothing was saved.";
    throw error;
  }
}
