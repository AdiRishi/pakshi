import { checkProvider } from "@repo/definition/check";
import type {
  BookingAnswer,
  CourierAnswer,
  CourierBooking,
  CourierNotice,
  CourierOffer,
  CourierParcel,
  CourierQuestion,
  ParcelStanding,
  Refused,
  SiteCourier,
} from "@repo/definition/wire";

import type { Courier } from "./site-definition.ts";

type Keys<Secret extends string> = { readonly [Name in Secret]: string };

/**
 * What Pakshi has to know about a company that takes parcels. The functions only say what the company
 * says. Pakshi keeps the bookings, and decides when to ask again.
 */
export interface NewCourier<Secret extends string> {
  /** Permanent, in small letters and digits, such as "swiftpost". Bookings keep it. */
  readonly id: string;
  /** What staff read, such as "Swiftpost". */
  readonly title: string;
  /**
   * The keys that the owner sets, with a sentence for them on where to find each. The names begin with
   * the `id` in capital letters, as in `{ SWIFTPOST_KEY: "In Swiftpost, open Settings, then Keys." }`.
   */
  readonly secrets: Readonly<Record<Secret, string>>;
  /** Whether the keys work. Throw if the company doesn't answer. */
  readonly check?: (secrets: Keys<NoInfer<Secret>>) => Promise<"ready" | "test" | "refused">;
  /** The ways in which your company would take a parcel. Nothing is booked yet. Staff read why it refuses. */
  readonly offers: (
    parcel: CourierParcel,
    secrets: Keys<NoInfer<Secret>>,
  ) => Promise<readonly CourierOffer[] | Refused>;
  /** Books an offer, which costs money. Refuse only if your company surely did nothing, and throw if you can't know. */
  readonly book: (
    booking: CourierBooking,
    secrets: Keys<NoInfer<Secret>>,
  ) => Promise<BookingAnswer | Refused>;
  /**
   * How a booking stands now, or `null` if your company cannot find it yet. Only `failed` rules out a charge. Pakshi asks it when the
   * answer of `book` got lost, so it has to find the booking also without a `reference`.
   */
  readonly look: (
    booking: CourierBooking,
    secrets: Keys<NoInfer<Secret>>,
  ) => Promise<BookingAnswer | null>;
  /** Gives back an unused label. Return "processing" until `look` confirms the refund. */
  readonly cancel?: (
    booking: CourierBooking,
    secrets: Keys<NoInfer<Secret>>,
  ) => Promise<Refused | "processing" | void>;
  /**
   * Where a parcel with this number is, or `null` if your company doesn't know it yet. Pakshi asks some
   * times a day until it is delivered. Without it, staff say what became of a parcel.
   */
  readonly follow?: (
    booking: CourierBooking & { readonly tracking: string },
    secrets: Keys<NoInfer<Secret>>,
  ) => Promise<ParcelStanding | null>;
  /**
   * Which booking a message of your company is about, or `null` if it is about none. Pakshi then asks
   * `follow`, so the message proves nothing and a forged one changes nothing. `body` is as it came.
   */
  readonly notice?: (
    message: { readonly headers: Headers; readonly body: string },
    secrets: Keys<NoInfer<Secret>>,
  ) => Promise<CourierNotice | null>;
}

/** What `defineCourier` was given, for the site that uses the courier. */
export interface CourierParts {
  readonly id: string;
  readonly about: SiteCourier;
  /** Runs the function that a question of the Runtime names, with the owner's keys. */
  readonly answer: (input: never) => Promise<CourierAnswer>;
}

/** What the Runtime sends. */
interface Asked {
  readonly question: CourierQuestion;
  readonly secrets: Keys<string>;
}

/** Lets staff book parcels with a company, and get their labels. */
export function defineCourier<
  const Id extends string,
  const Secret extends `${Uppercase<Id>}_${string}`,
>(courier: NewCourier<Secret> & { readonly id: Id }): Courier;
export function defineCourier(courier: NewCourier<string>): Courier {
  const { id, title, secrets } = courier;
  const problems = checkProvider(id, Object.keys(secrets), "courier");
  if (problems.length) throw new Error(problems.join("\n"));

  async function answer({ question, secrets: keys }: Asked): Promise<CourierAnswer> {
    const { ask, about } = question;
    switch (ask) {
      case "check":
        return courier.check?.(keys) ?? "ready";
      case "offers":
        return courier.offers(about, keys);
      case "book":
        return courier.book(about, keys);
      case "look":
        return courier.look(about, keys);
      case "cancel":
        return courier.cancel?.(about, keys);
      case "follow":
        return courier.follow?.(about, keys);
      case "readNotice":
        return courier.notice?.(
          {
            headers: new Headers(about.headers.map(([name, value]) => [name, value])),
            body: about.body,
          },
          keys,
        );
    }
  }
  const about = {
    title,
    secrets,
    cancels: courier.cancel !== undefined,
    follows: courier.follow !== undefined,
    notices: courier.notice !== undefined,
  };
  const parts: CourierParts = { id, about, answer };
  return parts;
}

export const partsOfCourier = (courier: Courier) =>
  // SAFETY: Only `defineCourier` makes one.
  courier as Courier & CourierParts;
