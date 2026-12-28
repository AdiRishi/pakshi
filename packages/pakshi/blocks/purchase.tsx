import type { ReactNode } from "react";

export const purchase =
  "grid max-w-5xl items-start gap-6 wrap-anywhere md:grid-cols-[1.12fr_1fr] md:gap-x-14";
export const side = "grid min-w-0 gap-3 rounded-xl bg-muted p-4 md:p-6";
export const heading = "m-0 text-lg font-semibold";

export const Row = ({
  name,
  help = "",
  amount,
}: {
  readonly name: ReactNode;
  readonly help?: string | undefined;
  readonly amount: ReactNode;
}) => (
  <div className="flex items-center justify-between gap-4 py-2">
    <dt className="min-w-0 wrap-anywhere">
      {name} {help && <span className="block text-sm">{help}</span>}
    </dt>
    <dd className="m-0 whitespace-nowrap tabular-nums">{amount}</dd>
  </div>
);
