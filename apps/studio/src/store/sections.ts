export const storeSections = [
  { to: "/store/products", label: "products" },
  { to: "/store/stock", label: "stock" },
  { to: "/store/regions", label: "regions" },
  { to: "/store/discounts", label: "discounts" },
  { to: "/store/gift-cards", label: "giftCards" },
] as const;

export type StoreSection = (typeof storeSections)[number];
