import { Button as BaseButton, type ButtonProps } from "@ui-sdk/react/button";
import type { ReactElement, ReactNode } from "react";

interface PlainLinkProps extends Pick<ButtonProps, "aria-label" | "tabIndex"> {
  /** The link of the app's router without its content, such as `<Link to="/orders" />`. */
  link: ReactElement;
  className?: string;
  children: ReactNode;
}

/**
 * A link without a look of its own. It is a part of ui-sdk, and not a plain `<a>`, because an agent
 * finds nothing else on a page.
 */
export const PlainLink = ({ link, ...props }: PlainLinkProps) => (
  <BaseButton data-variant="plain" render={link} {...props} />
);

/** A link in a text, such as to a customer or to an email address. */
export const TextLink = ({ link, children }: Pick<PlainLinkProps, "link" | "children">) => (
  <PlainLink
    link={link}
    className="decoration-control inline wrap-anywhere underline underline-offset-3 hover:decoration-current"
  >
    {children}
  </PlainLink>
);
