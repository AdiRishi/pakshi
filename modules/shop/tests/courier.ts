import type { Shop } from "./site.ts";

const box = { length: 30, width: 20, height: 10 };
export const sending = {
  sender: {
    name: "Moor & Loom",
    email: "hello@loom.example",
    phone: "01539 555123",
    line1: "12 Mill Street",
    line2: "",
    city: "Kendal",
    region: "",
    postcode: "LA9 4AB",
    country: "GB",
  },
  boxes: [{ ...box, id: "small", name: "Small", grams: 50 }],
};

export async function quote(shop: Shop, order: string) {
  const id = crypto.randomUUID();
  const [offer] = await shop.staff("couriers.offers", {
    id,
    order,
    courier: "post",
    grams: 650,
    box,
  });
  if (!offer) throw new Error("The post offered no service.");
  return { id, offer: offer.id };
}
