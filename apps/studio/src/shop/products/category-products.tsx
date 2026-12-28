import { productsCollection } from "@repo/definition";
import { LinkList, Section, useFormat } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useSite } from "../../shell/site.ts";
import { words } from "./list-words.ts";
import { useShopColumn } from "./shop-column.tsx";

const most = 10;

/** How many products a published category shows, and what stops the ones that nobody can buy. */
export function CategoryProducts({ id }: { id: string }) {
  const text = useWords(words);
  const { number } = useFormat();
  const [language] = useSite().languages;
  const { data: [count] = [] } = useQuery(ask("shop.category_counts", { categories: [id] }));
  const { products = 0, buyable = 0 } = count ?? {};
  const blocked = products - buyable;
  const { data } = useQuery({
    ...ask("content.list", {
      collection: productsCollection,
      language,
      show: "all",
      search: null,
      where: { "shop.availability": { is: "blocked", category: id } },
      orderBy: [],
      limit: most,
      cursor: null,
    }),
    enabled: blocked > 0,
  });
  const rows = data?.items ?? [];
  const [shop] = useShopColumn(rows, undefined);
  if (!count) return null;
  return (
    <Section title={text.products} description={text.categoryWhy}>
      <p>
        {text.inShop(products, number(products))}
        {products > 0 && `, ${buyable ? text.someBuyable(number(buyable)) : text.noneBuyable}`}.
      </p>
      {rows.length > 0 && (
        <LinkList
          label={text.notBuyable}
          rows={rows.map((row) => ({
            id: row.id,
            label: row.title,
            link: (
              <Link
                to="/content/$collection/$id"
                params={{ collection: productsCollection, id: row.id }}
              />
            ),
            detail: shop?.cell(row),
          }))}
        />
      )}
      {blocked > most && (
        <p className="text-muted-foreground">{text.moreBlocked(number(blocked - most))}</p>
      )}
    </Section>
  );
}
