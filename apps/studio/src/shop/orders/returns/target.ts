import type { Order } from "../../data.ts";
import type { Parcel } from "../parcel-list.tsx";
import type { Funding, Inspection, Options, Payment } from "./options.ts";

/** What the address of the returns page asks for. */
export interface Asked {
  readonly step?:
    | "buyer"
    | "carrier"
    | "lost"
    | "replace"
    | "goodwill"
    | "refund"
    | "exchange"
    | undefined;
  readonly inspection?: string | undefined;
  readonly parcel?: number | undefined;
  readonly request?: string | undefined;
}

/**
 * What staff decide something about in a step. `kind` and `id` stay the same while they change what they
 * typed, and whether the address names the parcel or there is only one. An ID from the site's code can
 * be any text, so a word before it keeps it apart from the other targets of its kind.
 */
export type Target =
  | {
      readonly kind: "inspect";
      readonly id: string;
      readonly parcel: Parcel;
      readonly from: "buyer" | "carrier";
      readonly request?: string;
    }
  | {
      readonly kind: "refund";
      readonly id: string;
      readonly inspection: Inspection;
      readonly funding: Funding;
    }
  | {
      readonly kind: "goodwill";
      readonly id: "goodwill";
      readonly payments: readonly Payment[];
      readonly funding: Funding;
    }
  | {
      readonly kind: "exchange";
      readonly id: string;
      readonly inspection: Inspection;
      readonly funding: Funding;
    }
  | {
      readonly kind: "replace";
      readonly id: string;
      readonly parcel: Parcel;
      readonly address: NonNullable<Order["address"]>;
    };

/** The parcels to choose from, if the step is about one of several and the address doesn't say which. */
export function parcelsToChoose(options: Options, { step, parcel, request }: Asked) {
  if (parcel !== undefined || (step === "buyer" && request)) return undefined;
  if (step !== "buyer" && step !== "carrier" && step !== "lost" && step !== "replace")
    return undefined;
  const choices = options[step === "replace" ? "carrier" : step];
  return choices.length > 1 ? choices : undefined;
}

/** `undefined` if the step has nothing to decide, such as after a colleague has done it. */
export function targetAt(order: Order, options: Options, asked: Asked): Target | undefined {
  const { step, inspection: wanted, parcel, request } = asked;
  const { funding } = order;
  if (step === "buyer" && request) {
    const row = order.returnRequests?.requests.find(
      (one) => one.id === request && one.state === "approved",
    );
    const sent = order.parcels.find((one) => one.number === row?.parcel);
    if (!sent || !row) return undefined;
    const things = sent.things.map((item) => ({
      ...item,
      returnable: row.things.find((one) => one.line === item.line)?.outstanding ?? 0,
    }));
    const id = `request ${request}`;
    return { kind: "inspect", id, parcel: { ...sent, things }, from: "buyer", request };
  }
  if (step === "goodwill")
    return options.goodwill.length && funding
      ? { kind: "goodwill", id: "goodwill", payments: options.goodwill, funding }
      : undefined;
  if (step === "refund" || step === "exchange") {
    const inspection = options.pending.find((one) => one.id === wanted);
    if (!inspection || !funding) return undefined;
    const isOpen = step === "refund" ? options.canRefund : options.canExchange;
    return isOpen(inspection.from)
      ? { kind: step, id: `return ${inspection.id}`, inspection, funding }
      : undefined;
  }
  if (!step || parcelsToChoose(options, asked)) return undefined;
  const choices = options[step === "replace" ? "carrier" : step];
  const selected =
    parcel === undefined ? choices[0] : choices.find(({ number }) => number === parcel);
  if (!selected) return undefined;
  const isLooked = selected.state === "back" && !selected.isUnseen;
  if (step === "lost" || (step === "replace" && isLooked))
    return options.replace && order.address
      ? { kind: "replace", id: selected.id, parcel: selected, address: order.address }
      : undefined;
  return step === "replace"
    ? undefined
    : { kind: "inspect", id: `${step} ${selected.id}`, parcel: selected, from: step };
}
