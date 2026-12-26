import { AddressSchema } from "@repo/addresses/schema";
import { StaffMoney } from "@repo/definition/schema";
import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const Text = Schema.NullOr(Schema.String);
const Positive = Schema.Finite.check(Schema.isGreaterThan(0));
/** The outside of a box, in centimetres. */
export const Box = Schema.Struct({ length: Positive, width: Positive, height: Positive });

/** From where the shop sends its parcels. A courier calls or writes there if one can't arrive. */
export const Sender = Schema.Struct({ ...AddressSchema.fields, email: Schema.String });

export const bookingStates = [
  /** Pakshi has asked the courier and doesn't know yet what became of it. It looks again by itself. */
  "asked",
  "booked",
  /** The courier took nothing, so nobody pays. */
  "failed",
  /** Staff gave the label back before anybody used it. */
  "cancelled",
] as const;

/** A parcel at a courier. */
const Booking = Schema.Struct({
  id: Schema.String,
  /** What staff call the courier. */
  courier: Schema.String,
  service: Schema.String,
  price: StaffMoney,
  state: Schema.Literals(bookingStates),
  tracking: Text,
  trackingUrl: Text,
  /** Why it failed, in the words of the courier. */
  because: Text,
  /** The number of the parcel that left with it, or `null` as long as it waits. */
  parcel: Schema.NullOr(Schema.Int),
  /** The label has another address than the order has now. */
  isForOldAddress: Schema.Boolean,
  /** Whether staff can give it back here, or have to do that at the courier. */
  canCancel: Schema.Boolean,
  at: Schema.Int,
});

const sending = { staff: { can: "orders.fulfil" } } as const;
const ofBooking = { thing: "booking" } as const;
/** `crypto.randomUUID()`, made when somebody opens the form, so that two clicks book one parcel. */
const id = Schema.NonEmptyString;

/** Books parcels with the couriers that a site brings. Without one, nobody sees any of it. */
export const couriers = contract("couriers", {
  operations: {
    all: operation({
      says: "The couriers of the site, and what each still needs before staff can book with it.",
      input: {},
      output: Schema.Struct({
        couriers: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            title: Schema.String,
            /** The keys that have no value, each with where the owner finds it. */
            missing: Schema.Array(Schema.Struct({ name: Schema.String, help: Schema.String })),
          }),
        ),
        sender: Schema.NullOr(Sender),
      }),
      who: sending,
      reads: true,
    }),
    save_sender: operation({
      says: "Says from where the shop sends its parcels.",
      input: { sender: Sender },
      output: Schema.Void,
      who: { staff: { can: "settings.edit" } },
    }),
    of_order: operation({
      says: "The parcels of an order that were booked with a courier, the latest first, and what a new one probably weighs.",
      input: { order: Schema.String },
      output: Schema.Struct({
        bookings: Schema.Array(Booking),
        /** Of all that still has to be sent. `null` if a product doesn't say what it weighs. */
        grams: Schema.NullOr(Schema.Finite),
        /** The one of the last parcel. */
        box: Schema.NullOr(Box),
      }),
      who: sending,
      reads: true,
    }),
    offers: operation({
      says: "Asks a courier what it would take for a parcel. Nothing is booked. It is refused if a label for this order waits already.",
      input: {
        id,
        order: Schema.String,
        courier: Schema.String,
        /** With the box. */
        grams: Positive,
        box: Box,
      },
      output: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          service: Schema.String,
          price: StaffMoney,
          days: Schema.NullOr(Schema.Finite),
        }),
      ),
      who: sending,
      waits: true,
      log: "never",
    }),
    book: operation({
      says: "Books one of these offers, which costs its price. The same call again books nothing more. If the courier doesn't answer, the booking stays `asked` and Pakshi finds out what became of it.",
      input: { id, offer: Schema.String },
      output: Booking,
      who: sending,
      waits: true,
      ...ofBooking,
    }),
    label: operation({
      says: "The label of a parcel as a PDF, in Base64. It has the address of the buyer on it.",
      input: { id },
      output: Schema.Struct({ pdf: Schema.String }),
      who: sending,
      waits: true,
      log: "never",
    }),
    cancel: operation({
      says: "Gives back a label that nobody has used, so that nobody pays for it.",
      input: { id },
      output: Schema.Void,
      who: sending,
      waits: true,
      ...ofBooking,
    }),
  },
});
