import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";

import { controlClass } from "./field.tsx";

/** The browser's own picker, which every keyboard, phone and screen reader already handles. */
export function Select(props: Omit<ComponentProps<"select">, "className">) {
  return (
    <div className="relative">
      <select {...props} className={clsx(controlClass, "appearance-none truncate pr-9")} />
      <ChevronDown
        aria-hidden
        className="text-muted pointer-events-none absolute inset-y-0 right-3 my-auto size-4"
      />
    </div>
  );
}
