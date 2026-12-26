import { Page as PageOfUi } from "@repo/ui";
import { useBlocker } from "@tanstack/react-router";
import { useCallback, useState, type ComponentProps } from "react";

/** A page of Studio. It asks before somebody goes to another one and loses what they typed. */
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
