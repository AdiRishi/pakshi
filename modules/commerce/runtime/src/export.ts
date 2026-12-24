import { exportRows, inMainUnit, type ExportedList } from "@pakshi/runtime";
import type { Overview } from "@repo/commerce-contract";
import type { ExportView } from "@repo/studio-contract/site";
import * as Effect from "effect/Effect";

const amount = (en: string, fr: string) => ({ type: "number", label: { en, fr } }) as const;
const text = (en: string, fr: string) => ({ type: "text", label: { en, fr } }) as const;
const yesNo = (en: string, fr: string) => ({ type: "boolean", label: { en, fr } }) as const;
const moment = (en: string, fr: string) => ({ type: "datetime", label: { en, fr } }) as const;

const iso = (time: number | null | undefined) =>
  time === null || time === undefined ? null : new Date(time).toISOString();

type Rows = Effect.Success<ReturnType<ExportedList["list"]>>["items"];
type File = Pick<ExportedList, "name" | "fields"> & { readonly rows: Rows };

/** One row for each variant, with its stock and a price for each region. */
function products({ products, variants, categories, prices, stock }: Overview): File {
  const regions = new Map(
    prices.map(({ market, currency }) => [`${market} ${currency}`, { market, currency }]),
  );
  const titles = new Map(categories.map(({ id, title }) => [id, title]));
  const counts = new Map(stock.map((count) => [count.variantId, count]));
  return {
    name: "products",
    fields: {
      product: text("Product", "Produit"),
      variant: text("Variant", "Variante"),
      sku: text("Stock code", "Référence"),
      categories: text("Categories", "Catégories"),
      shown: yesNo("Shown in the store", "Affiché dans la boutique"),
      onHand: { type: "integer", label: { en: "On hand", fr: "En stock" } },
      held: { type: "integer", label: { en: "In checkout", fr: "En cours de paiement" } },
      available: { type: "integer", label: { en: "Available", fr: "Disponible" } },
      taxClass: text("Tax class", "Classe de taxe"),
      ...Object.fromEntries(
        [...regions.keys()].map((region) => [
          region,
          amount(`Price in ${region}`, `Prix en ${region}`),
        ]),
      ),
    },
    rows: products.flatMap((product) =>
      variants
        .filter(({ productId }) => productId === product.id)
        .map((variant) => {
          const { onHand = 0, held = 0, available = 0 } = counts.get(variant.id) ?? {};
          const own = prices.filter(({ variantId, active }) => active && variantId === variant.id);
          return {
            id: variant.id,
            product: product.title,
            variant: variant.title,
            sku: variant.sku ?? null,
            categories: product.categories.map((id) => titles.get(id) ?? id).join(", "),
            shown: product.active && variant.active,
            ...(variant.fulfilment.kind === "physical" && { onHand, held, available }),
            taxClass: variant.taxClass,
            ...Object.fromEntries(
              own.map(({ market, currency, amount }) => [
                `${market} ${currency}`,
                inMainUnit(amount, currency),
              ]),
            ),
          };
        }),
    ),
  };
}

/** Whoever knows a card's code can spend it, so Commerce has none to give. */
const giftCards = ({ giftCards }: Overview): File => ({
  name: "gift-cards",
  fields: {
    balance: amount("Balance", "Solde"),
    held: amount("In checkout", "En cours de paiement"),
    available: amount("Available", "Disponible"),
    currency: text("Currency", "Devise"),
    active: yesNo("Can be used", "Utilisable"),
    expiresAt: moment("Expires", "Expire le"),
  },
  rows: giftCards.map(({ id, currency, balance, held, available, active, expiresAt }) => ({
    id,
    balance: inMainUnit(balance, currency),
    held: inMainUnit(held, currency),
    available: inMainUnit(available, currency),
    currency,
    active,
    expiresAt: iso(expiresAt),
  })),
});

const discounts = ({ discounts }: Overview): File => ({
  name: "discount-codes",
  fields: {
    code: text("Code", "Code"),
    label: text("Name", "Nom"),
    market: text("Region", "Région"),
    currency: text("Currency", "Devise"),
    percent: amount("Percent off", "Remise en pourcentage"),
    amount: amount("Amount off", "Montant de la remise"),
    minimum: amount("Minimum order", "Commande minimale"),
    startsAt: moment("Starts", "Début"),
    endsAt: moment("Ends", "Fin"),
    active: yesNo("Can be used", "Utilisable"),
  },
  rows: discounts.map(
    ({ code, label, market, currency, benefit, minimumSubtotal, startsAt, endsAt, active }) => ({
      id: code,
      code,
      label,
      market,
      currency,
      ...(benefit.kind === "percent"
        ? { percent: benefit.basisPoints / 100 }
        : { amount: inMainUnit(benefit.amount, currency) }),
      minimum: inMainUnit(minimumSubtotal, currency),
      startsAt: iso(startsAt),
      endsAt: iso(endsAt),
      active,
    }),
  ),
});

export const exported = { products, giftCards, discounts };

export function exportShop({ rows, ...file }: File, view: ExportView) {
  const list = () => Effect.succeed({ items: rows, nextCursor: null });
  return exportRows({ ...file, list }, view);
}
