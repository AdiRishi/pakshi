import type { FoundPage, ListView, Medium, MediaPage, Selection } from "@repo/ui";

import { orders, states, type Order } from "./orders.ts";

/** Stands in for a server: it takes its time, pages with cursors and can refuse. */
const wait = (time = 250, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, time);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new Error("Stopped"));
    });
  });

let stored: readonly Order[] = orders;

const isIn = <Value extends string | number>(from: Value | null, value: Value, to: Value | null) =>
  (from === null || value >= from) && (to === null || value <= to);

function fits(order: Order, { search, filters }: ListView) {
  const text = `${order.number} ${order.buyer} ${order.email}`.toLowerCase();
  return (
    text.includes(search.trim().toLowerCase()) &&
    Object.entries(filters).every(([name, value]) => {
      if ("choices" in value) {
        const read = { state: order.state, delivery: order.delivery, method: order.method }[name];
        return read !== undefined && value.choices.includes(read);
      }
      if ("picked" in value) return value.picked.some((buyer) => buyer.label === order.buyer);
      if ("days" in value) {
        const day = new Date(order.paidAt).toISOString().slice(0, 10);
        return isIn(value.days[0], day, value.days[1]);
      }
      if ("period" in value) {
        const day = new Date(order.paidAt).toISOString().slice(0, 10);
        return isIn(value.period === "lastWeek" ? "2026-12-20" : "2026-12-01", day, "2026-12-31");
      }
      return isIn(value.from, order.total, value.to);
    })
  );
}

const pageSize = 25;

export async function listOrders(view: ListView, cursor: string | null) {
  await wait();
  const found = stored.filter((order) => fits(order, view));
  const { by, isDescending } = view.sort ?? { by: "paidAt", isDescending: true };
  const sorted = found.toSorted((one, other) => {
    const order =
      by === "total"
        ? one.total - other.total
        : by === "number"
          ? Number(one.id) - Number(other.id)
          : one.paidAt - other.paidAt;
    return isDescending ? -order : order;
  });
  const start = Number(cursor ?? 0);
  const end = start + pageSize;
  return {
    rows: sorted.slice(start, end),
    total: found.length,
    next: end < found.length ? String(end) : null,
  };
}

export const countStates = () =>
  Object.fromEntries(
    states.map((state) => [state, stored.filter((order) => order.state === state).length]),
  );

export const readOrder = (id: string) => stored.find((order) => order.id === id);

export async function changeOrders(ids: readonly string[], change: (order: Order) => Order) {
  await wait(500);
  stored = stored.map((order) => (ids.includes(order.id) ? change(order) : order));
}

/** What a bulk action gets: some rows, or everything that the view shows. */
export const idsOf = (selection: Selection, view: ListView) =>
  selection.kind === "rows"
    ? selection.ids
    : stored
        .filter((order) => fits(order, view) && !selection.except.includes(order.id))
        .map(({ id }) => id);

export async function findBuyers(
  text: string,
  { signal, page }: { signal: AbortSignal; page: number },
): Promise<FoundPage> {
  await wait(300, signal);
  const all = [...new Map(stored.map(({ email, buyer }) => [email, buyer]))];
  const found = all.filter(([email, buyer]) =>
    `${buyer} ${email}`.toLowerCase().includes(text.trim().toLowerCase()),
  );
  return {
    items: found
      .slice(page * 6, page * 6 + 6)
      .map(([email, buyer]) => ({ value: email, label: buyer, hint: email })),
    hasMore: found.length > page * 6 + 6,
  };
}

const colours = ["#31417a", "#a63d2f", "#b98a2e", "#5b7f6b", "#8a4f7d", "#2f6f8f", "#c06c4e"];

/** A drawn swatch of cloth, so that this page needs no pictures of others. */
export const swatch = (at: number) => {
  const [ground = "", print = ""] = [colours[at % 7], colours[(at + 3) % 7]];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="${ground}"/><g fill="none" stroke="${print}" stroke-width="3">${Array.from(
    { length: 16 },
    (_, dot) =>
      `<circle cx="${10 + (dot % 4) * 20}" cy="${10 + Math.floor(dot / 4) * 20}" r="${4 + (at % 3) * 2}"/>`,
  ).join("")}</g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
};

const library: Medium[] = Array.from({ length: 34 }, (_, at) => ({
  id: `picture-${at}`,
  name: `${["Kurta", "Saree", "Duvet cover", "Cushion", "Dupatta"][at % 5]} ${at + 1}.jpg`,
  url: swatch(at),
  kind: "image",
}));

export async function findMedia(
  text: string,
  { signal, page }: { signal: AbortSignal; page: number },
): Promise<MediaPage> {
  await wait(300, signal);
  const found = library.filter(({ name }) => name.toLowerCase().includes(text.toLowerCase()));
  return {
    items: found.slice(page * 15, page * 15 + 15),
    hasMore: found.length > page * 15 + 15,
  };
}

export async function upload(
  file: File,
  { signal, onProgress }: { signal: AbortSignal; onProgress: (part: number) => void },
): Promise<Medium> {
  for (const part of [0.2, 0.5, 0.8, 1]) {
    await wait(250, signal);
    onProgress(part);
  }
  if (file.name.startsWith("broken")) throw new Error("The connection was lost.");
  return {
    id: crypto.randomUUID(),
    name: file.name,
    url: URL.createObjectURL(file),
    kind: file.type.startsWith("image/") ? "image" : "document",
  };
}

export { wait };
