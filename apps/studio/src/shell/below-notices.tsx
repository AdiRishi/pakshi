import { useBarHeight } from "@repo/ui";
import type { ReactNode } from "react";

import { ManyWorks } from "../many/works.tsx";
import { Looking } from "./looking.tsx";

/** A page below what Studio says on every page. That stays on the screen, so the page begins under it. */
export function BelowNotices({ children }: { children: ReactNode }) {
  const notices = useBarHeight("--notices-height");
  return (
    <div className="[--notices-top:var(--frame-top)]">
      <div ref={notices} className="bg-canvas sticky top-(--notices-top) z-10">
        <Looking />
        <ManyWorks />
      </div>
      <div className="[--frame-top:calc(var(--notices-top)+var(--notices-height,0px))]">
        {children}
      </div>
    </div>
  );
}
