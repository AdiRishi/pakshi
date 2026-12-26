import { Notice, useUi } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { useMayOpen } from "../shell/menu.tsx";
import { isBroken, providersQuery } from "./data.ts";
import { words } from "./words.ts";

/** Above the payments, when nobody can really pay. */
export function CannotPay() {
  const text = useWords(words);
  const { language } = useUi();
  const mayOpen = useMayOpen();
  const { data = [] } = useQuery(providersQuery);
  const broken = data.filter(isBroken);
  const isTest = data.length > 0 && data.every(({ state }) => state === "test");
  if (!broken.length && !isTest) return null;
  const provider = new Intl.ListFormat(language).format(broken.map(({ title }) => title));
  return (
    <Notice
      tone="waiting"
      actions={
        mayOpen("/settings/connections")
          ? [{ label: text.seeWhat, link: <Link to="/settings/connections" /> }]
          : []
      }
    >
      {isTest ? text.onlyTest : text.cannotPay(provider)}
    </Notice>
  );
}
