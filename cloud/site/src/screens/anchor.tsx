import type { ComponentProps } from "react";

/** A link to somewhere outside of this website, for the components that take a link. */
export const Anchor = ({ children, ...props }: ComponentProps<"a">) => <a {...props}>{children}</a>;
/** The same in a window of its own. */
export const Outside = (props: ComponentProps<"a">) => (
  <Anchor target="_blank" rel="noreferrer" {...props} />
);
