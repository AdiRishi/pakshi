import type { ComponentProps } from "react";

interface ButtonProps extends ComponentProps<"button"> {
  pending: boolean;
}

/** Stays focusable while pending, so the caller must ignore presses until it settles. */
export function Button({ pending, className = "", ...props }: ButtonProps) {
  return (
    <button
      {...props}
      aria-disabled={pending}
      className={`bg-ocean hover:bg-ink rounded-lg px-5 py-4 font-bold text-white aria-disabled:cursor-progress ${className}`}
    />
  );
}
