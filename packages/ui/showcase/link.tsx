import type { ComponentProps } from "react";

/** What `Link` of a router is in an app. The component that gets it fills it. */
export const PageLink = ({
  to,
  isOpen = false,
  children,
  ...props
}: { to: string; isOpen?: boolean } & ComponentProps<"a">) => (
  <a href={`#${to}`} aria-current={isOpen ? "page" : undefined} {...props}>
    {children}
  </a>
);
