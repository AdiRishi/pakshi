import { type RecordOf } from "pakshi";

import { site } from "./site";

export async function pack(parcel: RecordOf<typeof site.system.data.parcels>) {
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
}
