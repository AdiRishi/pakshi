import { Button, Page } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { homeLink } from "./places.ts";
import { useSite } from "./site.ts";
import { words } from "./words.ts";

/** For an address that leads nowhere, and for one that this person's role doesn't include. */
export function NotFound() {
  const site = useSite();
  const { notHere, notHereWhy, toHome } = useWords(words);
  return (
    <Page title={notHere}>
      <div className="grid justify-items-start gap-4">
        <p className="max-w-prose">{notHereWhy}</p>
        <Button label={toHome} link={<Link {...homeLink(site)} />} />
      </div>
    </Page>
  );
}
