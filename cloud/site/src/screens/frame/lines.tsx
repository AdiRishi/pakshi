import { type Action, Button } from "@repo/ui";
import type { ReactNode } from "react";

export const Lines = ({ children }: { readonly children: ReactNode }) => (
  <ul className="border-border divide-border divide-y border-y">{children}</ul>
);

export const Line = ({
  title,
  detail,
  actions = [],
  children,
}: {
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  readonly actions?: readonly Action[];
  readonly children?: ReactNode;
}) => (
  <li className="grid gap-2 py-3" data-line>
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="min-w-0">
        <p className="font-medium wrap-anywhere">{title}</p>
        {detail !== undefined && <div className="text-muted-foreground">{detail}</div>}
      </div>
      <div className="flex flex-wrap gap-2">
        {actions.map((action) => (
          <Button key={action.label} {...action} />
        ))}
      </div>
    </div>
    {children}
  </li>
);
