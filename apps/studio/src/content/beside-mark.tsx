import type { LinkRow } from "@repo/ui";
import type { ReactNode } from "react";

/** The state of a line at its end, or on a phone below its name, which needs the width there. */
export const besideMark = (mark: ReactNode, detail: string): Pick<LinkRow, "detail" | "end"> => ({
  detail: (
    <>
      <span className="text-foreground block sm:hidden">{mark}</span>
      {detail}
    </>
  ),
  end: <span className="hidden sm:inline">{mark}</span>,
});
