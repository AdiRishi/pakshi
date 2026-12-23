import { z } from "zod";

const storageKey = "weekend-walks-order-key";
const orderKey = z.object({ order: z.string().min(1), token: z.string().min(1) });

/** Keeps the key for this tab, so the order still opens after a reload. */
export function keepOrderKey(fragment: string) {
  const key = orderKey.safeParse(Object.fromEntries(new URLSearchParams(fragment.slice(1))));
  if (key.success) sessionStorage.setItem(storageKey, JSON.stringify(key.data));
}

export function readOrderKey() {
  const saved = sessionStorage.getItem(storageKey);
  if (!saved) return null;
  const { order: orderId, token } = orderKey.parse(JSON.parse(saved));
  return { orderId, token };
}
