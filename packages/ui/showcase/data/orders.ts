import type { Happening, Tone } from "@repo/ui";

export const states = ["toSend", "toCollect", "sent", "cancelled"] as const;
export type OrderState = (typeof states)[number];
export const stateNames: Record<OrderState, string> = {
  toSend: "To send",
  toCollect: "Ready to collect",
  sent: "Sent",
  cancelled: "Cancelled",
};
export const stateTones: Record<OrderState, Tone> = {
  toSend: "waiting",
  toCollect: "waiting",
  sent: "good",
  cancelled: "neutral",
};

export interface Order {
  readonly id: string;
  readonly number: string;
  readonly state: OrderState;
  readonly buyer: string;
  readonly email: string;
  readonly city: string;
  readonly delivery: string;
  readonly method: string;
  readonly lines: readonly {
    readonly name: string;
    readonly price: number;
    readonly count: number;
  }[];
  readonly total: number;
  readonly refunded: number;
  readonly paidAt: number;
  readonly history: readonly Happening[];
}

const buyers = [
  ["Meera Joshi", "Jaipur"],
  ["Farid Ansari", "Hyderabad"],
  ["Anu Pillai", "Kochi"],
  ["Kabir Mehta", "Mumbai"],
  ["Ishita Rao", "Bengaluru"],
  ["Tom Whitfield", "London"],
  ["Priya Nair", "Thiruvananthapuram"],
  ["Devika Shah", "Ahmedabad"],
  ["Arjun Reddy", "Hyderabad"],
  ["Leïla Ramdin", "Curepipe"],
  ["Sana Qureshi", "Lucknow"],
  ["Rohan Kulkarni", "Pune"],
] as const;
const things = [
  ["Bagru kurta, indigo, M", 1899_00],
  ["Dabu print saree, madder red", 4250_00],
  ["Block-printed duvet cover, king, Ajrakh blue", 5499_00],
  ["Cushion cover, Sanganeri rose, 45 cm", 649_00],
  ["Mulmul dupatta, haldi", 899_00],
  ["Gift card, ₹1,000", 1000_00],
] as const;
export const deliveries = ["Standard", "Express", "Collect in Jaipur"];
export const methods = ["UPI", "Card", "Cash on delivery"];

/** The same "random" numbers at every start, so that pictures of this page can be compared. */
let seed = 7;
function pick<Item>(from: readonly [Item, ...Item[]] | readonly Item[]) {
  seed = (seed * 48271) % 2147483647;
  const item = from[seed % from.length];
  if (item === undefined) throw new Error("There is nothing to pick from.");
  return item;
}

export const now = Date.parse("2026-12-26T09:40:00+05:30");
const hour = 3_600_000;

export const orders: Order[] = Array.from({ length: 240 }, (_, at) => {
  const [buyer, city] = pick(buyers);
  const delivery = pick(deliveries);
  const isOld = at > 34;
  const state: OrderState = isOld
    ? pick(["sent", "sent", "sent", "sent", "sent", "cancelled"] as const)
    : delivery === "Collect in Jaipur"
      ? "toCollect"
      : "toSend";
  const lines = Array.from({ length: pick([1, 1, 2, 3]) }, () => {
    const [name, price] = pick(things);
    return { name, price, count: pick([1, 1, 1, 2]) };
  });
  const paidAt = now - at * 5.3 * hour - pick([0, 1, 2]) * 700_000;
  const number = `#${1240 - at}`;
  return {
    id: String(1240 - at),
    number,
    state,
    buyer,
    email: `${buyer
      .toLowerCase()
      .normalize("NFD")
      .replaceAll(/[^a-z ]/gu, "")
      .replaceAll(" ", ".")}@example.com`,
    city,
    delivery,
    method: pick(methods),
    lines,
    total: lines.reduce((sum, { price, count }) => sum + price * count, 0),
    refunded: 0,
    paidAt,
    history: [
      { id: "paid", at: paidAt, title: `${buyer} paid`, tone: "good" as const },
      { id: "mail", at: paidAt + 40_000, title: "The confirmation went out by email" },
      ...(state === "sent"
        ? [
            {
              id: "sent",
              at: paidAt + 26 * hour,
              title: "Meera from the shop sent it",
              detail: "Delhivery 1498 2231 9921",
            },
          ]
        : []),
    ],
  };
});
