import { storedName } from "../fields/fields.ts";
import { productNames } from "../site/shop.ts";
import type { SiteDefinition } from "../site/site.ts";
import { checkFields } from "./fields.ts";
import { namesIn } from "./path.ts";

export function checkShop(
  site: Pick<SiteDefinition, "collections" | "languages" | "payments" | "shop">,
) {
  const { shop, payments } = site;
  if (!shop) return [];
  const problems = checkFields("shop", shop.fields, site, null);
  for (const [name, field] of Object.entries(shop.fields))
    if (productNames.has(name) || productNames.has(storedName(name, field)))
      problems.push(`shop.${name} has a name that every product has. Choose another name.`);
  if (!payments)
    problems.push('The shop needs payments. Add payments: { currencies: { GBP: "stripe" } }.');
  if (shop.path === undefined) return problems;
  const names = namesIn(shop.path);
  if (!names.includes("slug"))
    problems.push('The path of shop needs $slug, as in "/products/$slug".');
  for (const name of names)
    if (name !== "slug" && name !== "language")
      problems.push(`The path of shop has $${name}. Only $slug and $language can be in it.`);
  return problems;
}
