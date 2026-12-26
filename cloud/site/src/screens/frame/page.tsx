import { Empty, Page as PageOfUi } from "@repo/ui";
import { Link, useBlocker } from "@tanstack/react-router";
import { type ComponentProps, useCallback, useState } from "react";

import { useWords } from "../../words";
import { words } from "./words";

/** A page that asks before somebody goes to another one and loses what they typed. */
export function Page({ saving, ...props }: ComponentProps<typeof PageOfUi>) {
  const [ask, setAsk] = useState<(() => Promise<boolean>) | null>(null);
  useBlocker({
    disabled: ask === null,
    shouldBlockFn: async () => !(await ask?.()),
    // The form itself asks when somebody closes the window.
    enableBeforeUnload: false,
  });
  const onHasChanges = useCallback((next: typeof ask) => setAsk(() => next), []);
  return <PageOfUi {...props} saving={{ ...saving, onHasChanges }} />;
}

export function NotHere() {
  const text = useWords(words);
  return (
    <PageOfUi title={text.notHere}>
      <Empty title={text.notHereWhy} action={{ label: text.toSites, link: <Link to="/sites" /> }} />
    </PageOfUi>
  );
}

export function Broken() {
  const text = useWords(words);
  return (
    <PageOfUi title={text.broken}>
      <Empty title={text.brokenWhy} action={{ label: text.toSites, link: <Link to="/sites" /> }} />
    </PageOfUi>
  );
}
