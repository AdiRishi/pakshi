import { Button, Page } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { linkTo, useFirstPage, usePageNames } from "./menu.tsx";
import { words } from "./words.ts";

/** For an address that leads nowhere, and for one that this person's role doesn't include. */
export function NotFound() {
  const { notHere, notHereWhy, toPlace } = useWords(words);
  const { home } = usePageNames();
  const first = useFirstPage();
  return (
    <Page title={notHere}>
      <div className="grid justify-items-start gap-4">
        <p className="max-w-prose">{notHereWhy}</p>
        <Button
          label={toPlace(first?.label ?? home)}
          link={<Link {...(first ? linkTo(first) : { to: "/" })} />}
        />
      </div>
    </Page>
  );
}
