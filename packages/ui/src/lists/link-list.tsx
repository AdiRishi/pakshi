import { ChevronRight } from "lucide-react";
import type { ReactElement, ReactNode } from "react";

import { PlainLink } from "../actions/text-link.tsx";

export interface LinkRow {
  readonly id: string;
  readonly label: string;
  readonly link: ReactElement;
  /** Stands before it, such as how many wait. */
  readonly lead?: ReactNode;
  readonly detail?: ReactNode;
  /** At the end of the line, such as an amount. */
  readonly end?: ReactNode;
}

/** Lines that each lead somewhere: what waits, the settings, the last orders of somebody. */
export const LinkList = ({ label, rows }: { label: string; rows: readonly LinkRow[] }) => (
  <ul aria-label={label} className="ui-link-list">
    {rows.map(({ id, link, lead, detail, end, label: title }) => (
      <li key={id}>
        {lead !== undefined && <span data-lead>{lead}</span>}
        <span className="min-w-0 flex-1">
          <PlainLink link={link}>{title}</PlainLink>
          {detail !== undefined && <span data-detail>{detail}</span>}
        </span>
        {end !== undefined && <span data-end>{end}</span>}
        <ChevronRight
          aria-hidden
          className="text-muted-foreground size-4 shrink-0 self-center rtl:-scale-x-100"
        />
      </li>
    ))}
  </ul>
);
