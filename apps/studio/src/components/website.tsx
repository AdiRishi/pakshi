import type { ComponentProps } from "react";

/** A link to the site itself, in a tab of its own. */
export const Website = ({ to, children, ...props }: { to: string } & ComponentProps<"a">) => (
  <a href={to} target="_blank" rel="noreferrer" {...props}>
    {children}
  </a>
);
