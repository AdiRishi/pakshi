import { askToLeave, Page as PageOfUi } from "@repo/ui";
import { useBlocker } from "@tanstack/react-router";
import { useState, type ComponentProps } from "react";

/** A page of Studio. It asks before somebody goes to another one and loses what they typed. */
export function Page({ saving, ...props }: ComponentProps<typeof PageOfUi>) {
  const [hasChanges, setHasChanges] = useState(false);
  useBlocker({
    disabled: !hasChanges,
    shouldBlockFn: async () => !(await askToLeave()),
    // The form itself asks when somebody closes the window.
    enableBeforeUnload: false,
  });
  return <PageOfUi {...props} saving={{ ...saving, onHasChanges: setHasChanges }} />;
}
