import { Empty, LinkList, Loaded, Notice, Page, useFormat, useUi } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";

import { useWords } from "../../i18n/words.ts";
import { useSite } from "../../shell/site.ts";
import { useCountryName } from "../../shop/countries.ts";
import { useBackToSettings } from "../back.tsx";
import { deliveriesQuery } from "./data.ts";
import { words } from "./words.ts";

export function DeliveriesPage() {
  const text = useWords(words);
  const { language } = useUi();
  const { money } = useFormat();
  const { shop, languages } = useSite();
  const countryName = useCountryName();
  const query = useQuery(deliveriesQuery);
  const list = (countries: readonly string[]) =>
    new Intl.ListFormat(language).format(countries.map(countryName));
  const add = {
    label: text.add,
    icon: <Plus aria-hidden />,
    link: <Link to="/settings/delivery/new" />,
  };
  return (
    <Page title={text.title} back={useBackToSettings()} mainAction={add}>
      <Loaded from={query}>
        {(deliveries) => {
          if (!deliveries.length) return <Empty title={text.none}>{text.noneWhy}</Empty>;
          const missing = (shop?.deliverTo ?? []).filter((country) =>
            deliveries.every(({ countries }) => !countries.includes(country)),
          );
          return (
            <div className="grid max-w-3xl gap-5">
              {missing.length > 0 && <Notice tone="waiting">{text.missing(list(missing))}</Notice>}
              <LinkList
                label={text.title}
                rows={deliveries.map(({ id, name, collects, countries, price, freeFrom }) => ({
                  id,
                  label: name[languages[0]] ?? "",
                  detail: [
                    collects ? text.collected : list(countries),
                    price.$money[0] > 0 && freeFrom && text.freeFrom(money(...freeFrom.$money)),
                  ]
                    .filter(Boolean)
                    .join(". "),
                  end: price.$money[0] ? money(...price.$money) : text.free,
                  link: <Link to="/settings/delivery/$id" params={{ id }} />,
                }))}
              />
            </div>
          );
        }}
      </Loaded>
    </Page>
  );
}
