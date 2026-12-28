import { Empty, Page as PageOfUi } from "@repo/ui";
import { getRouteApi, Link, useBlocker, useRouter } from "@tanstack/react-router";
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

const app = getRouteApi("/_app");

export function NotHere() {
  const text = useWords(words);
  const { email } = app.useLoaderData();
  return (
    <PageOfUi title={text.notHere}>
      <Empty title={text.notHereWhy} action={{ label: text.toSites, link: <Link to="/sites" /> }}>
        {text.notHereHelp(email)}
      </Empty>
    </PageOfUi>
  );
}

export function Broken() {
  const text = useWords(words);
  const router = useRouter();
  return (
    <PageOfUi title={text.broken}>
      <Empty
        title={text.brokenWhy}
        action={{ label: text.loadAgain, onAction: () => router.invalidate() }}
      >
        {text.brokenHelp}
      </Empty>
    </PageOfUi>
  );
}
