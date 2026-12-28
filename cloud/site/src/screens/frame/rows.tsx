import { type Action, ActionMenu, Button, Mark, TextLink, type Tone } from "@repo/ui";
import type { ReactElement, ReactNode } from "react";

/** Lines from edge to edge of the panel that they stand in. */
export const Rows = ({
  label,
  children,
}: {
  readonly label?: string;
  readonly children: ReactNode;
}) => (
  <ul
    aria-label={label}
    className="border-border divide-border -mx-(--ui-inset) divide-y border-t not-last:border-b last:-mb-(--ui-inset)"
  >
    {children}
  </ul>
);

/** Stands before a line and says what kind of thing it is, for whoever looks quickly. */
const Tile = ({ children }: { readonly children: ReactNode }) => (
  <span
    aria-hidden
    className="border-border text-muted-foreground rounded-ui bg-background grid size-8 shrink-0 place-items-center border [&>svg]:size-4"
  >
    {children}
  </span>
);

interface RowProps {
  readonly icon?: ReactNode;
  readonly title: ReactNode;
  /** Where the title leads. */
  readonly link?: ReactElement | undefined;
  readonly detail?: ReactNode;
  readonly state?: { readonly tone: Tone; readonly label: string } | undefined;
  /** What stands at the end in quiet text, such as when it happened. */
  readonly end?: ReactNode;
  readonly actions?: readonly Action[];
  readonly more?: {
    readonly label: string;
    readonly groups: readonly (readonly Action[])[];
  };
  /** What belongs to it and needs the whole width. */
  readonly children?: ReactNode;
}

/** One thing in a list: what it is, how it is, and what to do with it, always in this order. */
export const Row = ({
  icon,
  title,
  link,
  detail,
  state,
  end,
  actions = [],
  more,
  children,
}: RowProps) => (
  <li className="grid grid-cols-[minmax(0,1fr)] gap-3 px-(--ui-inset) py-3" data-line>
    <div className="flex items-start gap-3">
      {icon !== undefined && <Tile>{icon}</Tile>}
      <div className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-semibold wrap-anywhere">
            {link ? <TextLink link={link}>{title}</TextLink> : title}
          </p>
          {detail !== undefined && (
            <div className="text-muted-foreground text-pretty wrap-anywhere">{detail}</div>
          )}
        </div>
        {(state || end !== undefined) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {end !== undefined && <span className="text-muted-foreground">{end}</span>}
            {state && <Mark tone={state.tone}>{state.label}</Mark>}
          </div>
        )}
        {actions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {actions.map((action) => (
              <Button key={action.label} {...action} />
            ))}
          </div>
        )}
      </div>
      {/* Outside of what wraps, so that it stays at the end of the first line on a phone. */}
      {more && (
        <div className="shrink-0 md:self-center">
          <ActionMenu variant="quiet" {...more} />
        </div>
      )}
    </div>
    {children}
  </li>
);
