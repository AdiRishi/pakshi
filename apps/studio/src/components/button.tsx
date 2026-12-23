import { Button as BaseButton } from "@base-ui/react/button";
import clsx from "clsx";
import type { ComponentProps, ReactNode } from "react";

const variants = {
  primary: "bg-river text-white hover:bg-river-hover",
  secondary: "bg-white text-ink ring-1 ring-control/50 ring-inset hover:bg-mist hover:ring-control",
  quiet: "text-ink hover:bg-ink/6",
  danger: "bg-danger text-white hover:bg-danger/90",
};

interface ButtonStyle {
  variant?: keyof typeof variants | undefined;
  iconOnly?: boolean;
}

export function buttonClass({ variant = "secondary", iconOnly = false }: ButtonStyle = {}) {
  return clsx(
    "relative inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-colors duration-150 select-none lg:h-9",
    "disabled:opacity-50 data-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
    iconOnly ? "w-10 lg:w-9" : "px-3.5",
    variants[variant],
  );
}

type ButtonProps = Omit<ComponentProps<typeof BaseButton>, "className"> & {
  variant?: keyof typeof variants;
  icon?: ReactNode;
  pending?: boolean;
};

export function Button({ variant, icon, pending = false, children, ...props }: ButtonProps) {
  return (
    <BaseButton
      {...props}
      className={buttonClass({ variant })}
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

export function Spinner() {
  return (
    <span
      aria-hidden
      className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent"
    />
  );
}
