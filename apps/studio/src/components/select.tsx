import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";

import { controlClass } from "./field.tsx";

/** The browser's own picker, which every keyboard, phone and screen reader already handles. */
export const Select = (props: Omit<ComponentProps<"select">, "className">) => (
  <div className="relative">
    <select {...props} className={clsx(controlClass, "appearance-none truncate pr-9")} />
    <ChevronDown
      aria-hidden
      className="text-muted-foreground pointer-events-none absolute inset-y-0 right-3 my-auto size-4"
    />
  </div>
);
