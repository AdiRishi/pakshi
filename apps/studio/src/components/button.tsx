import { Button as BaseButton } from "@base-ui/react/button";
import clsx from "clsx";
import type { ComponentProps, ReactNode } from "react";

const variants = {
  primary: "bg-action text-action-ink hover:bg-action-hover",
  secondary:
    "bg-raised text-ink ring-1 ring-control/50 ring-inset hover:bg-wash hover:ring-control",
  quiet: "text-ink hover:bg-ink/7",
  danger: "bg-danger-action text-danger-action-ink hover:opacity-90",
};

interface ButtonStyle {
  variant?: keyof typeof variants | undefined;
  iconOnly?: boolean;
  /** For a label that the site wrote, which can be longer than there is room. */
  wraps?: boolean;
}

export function buttonClass({
  variant = "secondary",
  iconOnly = false,
  wraps = false,
}: ButtonStyle = {}) {
  return clsx(
    "relative inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors duration-150 select-none",
    wraps
      ? "min-h-11 max-w-full py-1.5 text-balance wrap-anywhere lg:min-h-9"
      : "h-11 shrink-0 whitespace-nowrap lg:h-9",
    "disabled:opacity-50 data-disabled:opacity-50 [&_svg]:size-4.5 [&_svg]:shrink-0 lg:[&_svg]:size-4",
    iconOnly ? "w-11 lg:w-9" : "px-4 lg:px-3.5",
    variants[variant],
  );
}

type ButtonProps = Omit<ComponentProps<typeof BaseButton>, "className"> & {
  variant?: keyof typeof variants | undefined;
  icon?: ReactNode;
  pending?: boolean;
  wraps?: boolean;
};

export function Button({
  variant,
  icon,
  pending = false,
  wraps = false,
  children,
  ...props
}: ButtonProps) {
  return (
    <BaseButton
      {...props}
      className={buttonClass({ variant, wraps })}
      disabled={pending || props.disabled}
      focusableWhenDisabled={pending}
      aria-busy={pending}
    >
      {pending ? <Spinner /> : icon}
      {children}
    </BaseButton>
  );
}

type IconButtonProps = Omit<ComponentProps<typeof BaseButton>, "className" | "aria-label"> & {
  label: string;
};

export function IconButton({ label, ...props }: IconButtonProps) {
  return (
    <BaseButton
      {...props}
      className={buttonClass({ variant: "quiet", iconOnly: true })}
      aria-label={label}
      title={label}
    />
  );
}

export const Spinner = () => (
  <span
    aria-hidden
    className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent"
  />
);
