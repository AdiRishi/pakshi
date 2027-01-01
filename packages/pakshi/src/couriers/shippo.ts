import { math } from "@repo/definition/numbers/site";
import type {
  BookingAnswer,
  CourierAddress,
  CourierOffer,
  Json,
  ParcelStanding,
} from "@repo/definition/wire";

import { defineCourier } from "../definition/courier.ts";

// https://docs.goshippo.com/spec/shippoapi/public-api.yaml
const api = "https://api.goshippo.com";
const isTest = (token: string) => token.trim().startsWith("shippo_test_");
const testKey = { refused: "Shippo needs a live key to book a parcel." };

interface Message {
  readonly text?: string;
}
interface Shipment {
  readonly rates: readonly {
    readonly object_id: string;
    readonly amount: string;
    readonly currency: string;
    readonly provider: string;
    readonly servicelevel: { readonly name?: string };
    readonly estimated_days?: number | null;
    /** The label of a test key takes no parcel anywhere. */
    readonly test?: boolean;
  }[];
  readonly messages?: readonly Message[];
}
type Rate = Shipment["rates"][number];
interface Transaction {
  readonly object_id: string;
  readonly status:
    | "WAITING"
    | "QUEUED"
    | "SUCCESS"
    | "ERROR"
    | "REFUNDED"
    | "REFUNDPENDING"
    | "REFUNDREJECTED";
  readonly label_url?: string | null;
  readonly tracking_number?: string | null;
  readonly tracking_url_provider?: string | null;
  readonly messages?: readonly Message[];
}

/** Shippo says why not. Everything else that isn't an answer throws, because then nobody knows. */
class ShippoSaidNo extends Error {}

async function ask<Answer>(token: string, path: string, body?: Json): Promise<Answer> {
  const response = await fetch(`${api}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `ShippoToken ${token.trim()}`,
      "Content-Type": "application/json",
      "SHIPPO-API-VERSION": "2018-02-08",
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (response.ok) return response.json();
  if (response.status === 401) throw new ShippoSaidNo("Shippo doesn't know this key.");
  const said = (await response.text()).slice(0, 500);
  if (response.status === 400) throw new ShippoSaidNo(textsIn(said).join(" ") || said);
  throw new Error(`Shippo answered ${response.status}: ${said}`);
}

/** What a courier asks. A currency with fewer decimals than Shippo writes gets the nearest amount. */
function offerOf(rate: Rate): CourierOffer {
  const price = math.readMoney(rate.amount, rate.currency);
  if (!price) throw new Error("Shippo answered a price that is no number.");
  return {
    id: rate.object_id,
    service: [rate.provider, rate.servicelevel.name].filter(Boolean).join(" "),
    price: { minorUnits: price.rounded("half-up").units, currency: rate.currency },
    days: rate.estimated_days,
  };
}

/** The sentences in `{ "address_to": [{ "zip": ["This field is required."] }] }`, each with its field. */
function textsIn(json: string): readonly string[] {
  const texts: string[] = [];
  try {
    JSON.parse(json, (name, value) => {
      if (typeof value === "string") texts.push(/\D/u.test(name) ? `${name}: ${value}` : value);
      return value;
    });
  } catch {
    return [];
  }
  return texts;
}

const saidIn = (messages: readonly Message[] = []) =>
  [...new Set(messages.flatMap(({ text }) => text || []))].join(" ");

async function orRefused<Answer>(work: Promise<Answer>) {
  try {
    return await work;
  } catch (error) {
    if (error instanceof ShippoSaidNo) return { refused: error.message };
    throw error;
  }
}

const addressFor = ({ line1, line2, region, postcode, ...rest }: CourierAddress) => ({
  ...rest,
  street1: line1,
  street2: line2,
  state: region,
  zip: postcode,
});

/** Between two countries of the EU, a parcel needs no papers for the customs. */
const union = new Set(
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split(" "),
);
const needsCustoms = (from: string, to: string) =>
  from !== to && !(union.has(from) && union.has(to));

function bookingOf(transaction: Transaction): BookingAnswer {
  const { object_id: reference, status, messages, label_url: label } = transaction;
  switch (status) {
    case "WAITING":
    case "QUEUED":
      return { state: "processing", reference };
    case "ERROR":
      return { state: "failed", because: saidIn(messages) };
    case "REFUNDPENDING":
      return { state: "processing", reference };
    case "REFUNDED":
      return { state: "failed" };
    case "SUCCESS":
    case "REFUNDREJECTED":
      if (!label) throw new Error(`Shippo has no label for ${reference}.`);
      return {
        state: "booked",
        reference,
        label,
        tracking: transaction.tracking_number,
        trackingUrl: transaction.tracking_url_provider,
      };
  }
}

interface Track {
  readonly tracking_status?: {
    readonly status: "UNKNOWN" | "PRE_TRANSIT" | "TRANSIT" | "DELIVERED" | "RETURNED" | "FAILURE";
    readonly status_date?: string;
    readonly object_updated: string;
    readonly substatus?: { readonly code: string } | null;
  } | null;
}
const states = {
  PRE_TRANSIT: "waiting",
  TRANSIT: "sent",
  DELIVERED: "delivered",
  // On its way back, or back already. Only the shop knows when it has it again.
  RETURNED: "refused",
  FAILURE: "refused",
} as const;

function standingOf({ tracking_status: said }: Track): ParcelStanding | null {
  if (!said || said.status === "UNKNOWN") return null;
  const isLost = said.substatus?.code === "package_lost";
  return {
    state: isLost ? "lost" : states[said.status],
    at: new Date(said.status_date ?? said.object_updated),
  };
}

/** Compares and books many couriers of the US, Canada, Britain, Europe and Australia through one account. */
export const shippo = () =>
  defineCourier({
    id: "shippo",
    title: "Shippo",
    secrets: {
      SHIPPO_TOKEN: "In Shippo, open Settings, then API. Use a live token to book parcels.",
    },
    check: async ({ SHIPPO_TOKEN }) => {
      if (isTest(SHIPPO_TOKEN)) return "test";
      const result = await orRefused(ask<object>(SHIPPO_TOKEN, "/carrier_accounts/?results=1"));
      if ("refused" in result) return "refused";
      return "ready";
    },
    offers: async ({ from, to, grams, box }, { SHIPPO_TOKEN }) => {
      if (isTest(SHIPPO_TOKEN)) return testKey;
      if (needsCustoms(from.country, to.country))
        return {
          refused:
            "This parcel needs papers for the customs, which Pakshi doesn't write. Book it at Shippo, and type its number here.",
        };
      return orRefused(
        ask<Shipment>(SHIPPO_TOKEN, "/shipments/", {
          address_from: addressFor(from),
          address_to: addressFor(to),
          parcels: [
            {
              length: String(box.length),
              width: String(box.width),
              height: String(box.height),
              distance_unit: "cm",
              weight: String(grams),
              mass_unit: "g",
            },
          ],
          async: false,
        }).then(({ rates, messages }) => {
          if (!rates.length)
            return { refused: saidIn(messages) || "No courier of this account takes the parcel." };
          const live = rates.filter((rate) => !rate.test);
          if (!live.length) return testKey;
          return live.map(offerOf);
        }),
      );
    },
    book: async ({ id, offer }, { SHIPPO_TOKEN }) => {
      if (isTest(SHIPPO_TOKEN)) return testKey;
      return orRefused(
        ask<Transaction>(SHIPPO_TOKEN, "/transactions/", {
          rate: offer,
          label_file_type: "PDF_4x6",
          metadata: `Pakshi ${id}`,
          async: false,
        }).then(bookingOf),
      );
    },
    look: async ({ offer, reference }, { SHIPPO_TOKEN }) => {
      if (reference !== null)
        return bookingOf(await ask<Transaction>(SHIPPO_TOKEN, `/transactions/${reference}`));
      // Each offer belongs to one booking of Pakshi, so whatever was bought for it is this one.
      const { results } = await ask<{ readonly results: readonly Transaction[] }>(
        SHIPPO_TOKEN,
        `/transactions/?rate=${encodeURIComponent(offer)}`,
      );
      const found = results.find(({ status }) => status !== "ERROR") ?? results[0];
      return found ? bookingOf(found) : null;
    },
    cancel: async ({ reference }, { SHIPPO_TOKEN }) => {
      const answer = await orRefused(
        ask<{ readonly status: "QUEUED" | "PENDING" | "SUCCESS" | "ERROR" }>(
          SHIPPO_TOKEN,
          "/refunds/",
          { transaction: reference, async: false },
        ),
      );
      if ("refused" in answer) return answer;
      if (answer.status === "ERROR") return { refused: "Shippo doesn't take this label back." };
      if (answer.status !== "SUCCESS") return "processing";
    },
    follow: async ({ offer, tracking }, { SHIPPO_TOKEN }) => {
      const rate = await ask<{ readonly carrier_account: string }>(SHIPPO_TOKEN, `/rates/${offer}`);
      const { carrier } = await ask<{ readonly carrier: string }>(
        SHIPPO_TOKEN,
        `/carrier_accounts/${rate.carrier_account}`,
      );
      const path = `/tracks/${carrier}/${encodeURIComponent(tracking)}`;
      return standingOf(await ask<Track>(SHIPPO_TOKEN, path));
    },
    notice: async ({ body }) => {
      // SAFETY: Whatever somebody sends, only a number that Pakshi booked leads anywhere.
      const message = JSON.parse(body) as {
        readonly data?: { readonly tracking_number?: string };
      } | null;
      const tracking = message?.data?.tracking_number;
      return tracking ? { tracking } : null;
    },
  });
