import { LinkList, Loaded, Mark, Page } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";

import { useWords } from "../../i18n/words.ts";
import { useLocations } from "../../shop/stock/items.ts";
import { useBackToSettings } from "../back.tsx";
import { words } from "./words.ts";

export function LocationsPage() {
  const text = useWords(words);
  const { query } = useLocations();
  return (
    <Page
      title={text.title}
      facts={text.why}
      back={useBackToSettings()}
      mainAction={{
        label: text.add,
        icon: <Plus aria-hidden />,
        link: <Link to="/settings/locations/new" />,
      }}
    >
      <Loaded from={query}>
        {(locations) => (
          <div className="max-w-3xl">
            <LinkList
              label={text.title}
              rows={locations.map(({ id, name, address, pickup, active }) => ({
                id,
                label: name,
                detail: [
                  address
                    ? [address.line1, address.city, address.postcode].filter(Boolean).join(", ")
                    : text.noAddress,
                  pickup ? text.stockAndPickup : text.stockOnly,
                ].join(" · "),
                end: active ? <Mark tone="good">{text.open}</Mark> : <Mark>{text.closed}</Mark>,
                link: <Link to="/settings/locations/$id" params={{ id }} />,
              }))}
            />
          </div>
        )}
      </Loaded>
    </Page>
  );
}
