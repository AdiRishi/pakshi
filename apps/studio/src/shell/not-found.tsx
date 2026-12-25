import { Button, Page } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

/** For an address that leads nowhere, and for one that this person's role doesn't include. */
export function NotFound() {
  const { notHere, notHereWhy, toHome } = useWords(words);
  return (
    <Page title={notHere}>
      <p className="mb-4 max-w-prose">{notHereWhy}</p>
      <Button label={toHome} link={<Link to="/" />} />
    </Page>
  );
}
