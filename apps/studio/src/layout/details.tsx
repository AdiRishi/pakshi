import type { ReactNode } from "react";

/** Values with their names, as on an index card. */
export const Details = ({ children }: { children: ReactNode }) => (
  <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-[minmax(7rem,11rem)_minmax(0,1fr)]">
    {children}
  </dl>
);

export const Detail = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid gap-0.5 sm:contents">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="min-w-0">{children}</dd>
  </div>
);
