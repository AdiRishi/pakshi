import type { ComponentProps } from "react";

/** A link that leaves Studio, such as to an email address. A `TextLink` or a `Button` gives it its look. */
export const Anchor = ({ children, ...props }: ComponentProps<"a">) => (
  <a rel="noreferrer" {...props}>
    {children}
  </a>
);
