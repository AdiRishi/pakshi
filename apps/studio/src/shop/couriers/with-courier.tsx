import { useFormat } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import type { Parcel } from "../orders/parcel-list.tsx";
import type { Booking } from "./data.ts";
import { useBookedText } from "./label-waits.tsx";
import { words } from "./words.ts";

/**
 * What a parcel was booked as, and what its courier says about it. Staff can say something else, and then
 * both are there.
 */
export function WithCourier({ parcel, booking }: { parcel: Parcel; booking: Booking }) {
  const text = useWords(words);
  const describe = useBookedText();
  const { momentInside } = useFormat();
  const { said, courier } = booking;
  const { state } = parcel;
  const isReported = state !== "sent" && state !== "packed";
  const says = !said
    ? !isReported && text.saysNothing(courier)
    : text.says[said.state](courier, momentInside(said.at));
  return (
    <>
      <p className="text-muted-foreground">
        {isReported && said?.state === state
          ? text.saidSo(courier)
          : [isReported && text.teamSaidSo, says].filter(Boolean).join(" ")}
      </p>
      <p>{describe(booking)}</p>
    </>
  );
}
