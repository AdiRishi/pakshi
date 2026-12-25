import { Link, type LinkProps } from "@tanstack/react-router";

const tabClass =
  "text-muted-foreground hover:text-ink aria-[current=page]:text-ink aria-[current=page]:border-accent -mb-px flex min-h-11 shrink-0 items-center border-b-2 border-transparent font-medium whitespace-nowrap lg:min-h-9";

/** Pages that belong together, side by side. */
export const PageTabs = ({
  label,
  tabs,
}: {
  label: string;
  tabs: readonly { readonly to: NonNullable<LinkProps["to"]>; readonly label: string }[];
}) => (
  <nav
    aria-label={label}
    className="border-line mb-5 flex [scrollbar-width:none] gap-6 overflow-x-auto border-b"
  >
    {tabs.map((tab) => (
      <Link
        key={tab.to}
        to={tab.to}
        activeOptions={{ exact: true, includeSearch: false }}
        className={tabClass}
      >
        {tab.label}
      </Link>
    ))}
  </nav>
);
