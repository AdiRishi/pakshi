import type { Refused, Written } from "./payment-provider.ts";

/** An amount as staff and buyers know it, in the smallest unit of its currency. */
interface Price {
  readonly minorUnits: number;
  readonly currency: string;
}

/** Where a parcel leaves from or goes. What somebody left out is empty. */
export interface CourierAddress {
  /** Whoever is there, or the business. */
  readonly name: string;
  readonly phone: string;
  readonly email: string;
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  /** A code where the country has them, such as "OR". */
  readonly region: string;
  readonly postcode: string;
  /** Such as "GB". */
  readonly country: string;
}

/** What somebody has packed. */
export interface CourierParcel {
  readonly from: CourierAddress;
  readonly to: CourierAddress;
  /** With the box. */
  readonly grams: number;
  /** The outside of the box, in centimetres. */
  readonly box: { readonly length: number; readonly width: number; readonly height: number };
}

/** One way in which a courier would take a parcel. */
export interface CourierOffer {
  /** How your company calls exactly this offer. Whoever books it pays its price. */
  readonly id: string;
  /** What staff read, such as "Royal Mail Tracked 48". */
  readonly service: string;
  readonly price: Price;
  /** How long it takes, if your company says it. */
  readonly days?: number | null | undefined;
}

export interface CourierBooking {
  /** Pakshi's name for this booking. It asks again with the same one, and then it has to be the same parcel. */
  readonly id: string;
  /** The `id` of the offer that staff chose. */
  readonly offer: string;
  /** What `book` or `look` said about it before, or `null` if no answer arrived. */
  readonly reference: string | null;
}

/** How a booking stands. */
export type BookingAnswer =
  /** Your company still works on it. Pakshi looks again. */
  | { readonly state: "processing"; readonly reference?: string | null | undefined }
  | {
      readonly state: "booked";
      /** How your company calls the booking. */
      readonly reference: string;
      /** The number of the parcel, if it has one. */
      readonly tracking?: string | null | undefined;
      /** Where the buyer can follow it. */
      readonly trackingUrl?: string | null | undefined;
      /** Where the label is, as a PDF. Pakshi fetches it each time staff print. */
      readonly label: string;
    }
  /** Nothing was booked, or it was cancelled. Nobody pays for it. */
  | { readonly state: "failed"; readonly because?: string | null | undefined };

/** Where a parcel is, as your company says it. */
export interface ParcelStanding {
  /**
   * `waiting`: your company doesn't have it yet. `refused`: it can't be delivered, or the buyer didn't take
   * it, and it is still with your company. `back`: the shop has it again.
   */
  readonly state: "waiting" | "sent" | "refused" | "delivered" | "back" | "lost";
  /** When that happened. Of two reports, Pakshi believes the later one. */
  readonly at: Date;
}

/** Which booking a message of your company is about. */
export type CourierNotice = { readonly reference: string } | { readonly tracking: string };

/** What the Runtime asks a courier. */
export interface CourierQuestions {
  readonly check: null;
  readonly offers: CourierParcel;
  readonly book: CourierBooking;
  readonly look: CourierBooking;
  readonly cancel: CourierBooking;
  readonly follow: CourierBooking & { readonly tracking: string };
  readonly readNotice: {
    readonly headers: readonly (readonly [name: string, value: string])[];
    readonly body: string;
  };
}
export type CourierQuestion = {
  readonly [Name in keyof CourierQuestions]: {
    readonly ask: Name;
    readonly about: Written<CourierQuestions[Name]>;
  };
}[keyof CourierQuestions];
export type CourierAnswer =
  | "processing"
  | "ready"
  | "test"
  | "refused"
  | readonly CourierOffer[]
  | BookingAnswer
  | ParcelStanding
  | CourierNotice
  | Refused
  | null
  | undefined
  | void;

/** What the Runtime has to know about a courier. Its code runs in the site. */
export interface SiteCourier {
  /** What staff read. */
  readonly title: string;
  /** The names of the keys, each with a sentence on where the owner finds it. */
  readonly secrets: { readonly [name: string]: string };
  /** Whether a booking can be cancelled from here. */
  readonly cancels: boolean;
  /** Whether it says where a parcel is. */
  readonly follows: boolean;
  /** Whether it can send messages, so that Pakshi hears of a parcel at once. */
  readonly notices: boolean;
}
