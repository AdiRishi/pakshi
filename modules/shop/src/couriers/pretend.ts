import type { BookingAnswer, CourierOffer } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Couriers } from "./service.ts";

const offers = [
  { id: "slow", service: "Pretend Post", price: { minorUnits: 420, currency: "GBP" }, days: 3 },
  { id: "fast", service: "Pretend Express", price: { minorUnits: 890, currency: "GBP" }, days: 1 },
] satisfies readonly CourierOffer[];

/** An empty page, which every reader of PDFs opens. */
const page = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 288 432]>>endobj
trailer<</Root 1 0 R>>
%%EOF`;

/** Books every parcel for nothing, on a developer's computer and in tests of a site. */
export const pretendCouriers = Layer.succeed(Couriers, {
  missing: () => Effect.succeed([]),
  ask: (_courier, { ask, about }) => {
    if (ask === "check") return Effect.succeed("pretend");
    if (ask === "offers") return Effect.succeed(offers);
    if (ask === "cancel" || ask === "follow" || ask === "readNotice") return Effect.succeed(null);
    const booked = {
      state: "booked",
      reference: about.id,
      tracking: `PRETEND${about.id.slice(0, 8).toUpperCase()}`,
      label: "https://courier.invalid/label.pdf",
    } satisfies BookingAnswer;
    return Effect.succeed(booked);
  },
  loadLabel: () => Effect.sync(() => new TextEncoder().encode(page)),
});
