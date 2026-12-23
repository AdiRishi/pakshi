import type { ComponentProps } from "react";

export type StopState = "passed" | "here" | "ahead";

/** One step on a trail. Use it inside a list with the `route trail` classes. */
export function Stop({ state, ...props }: ComponentProps<"li"> & { state: StopState }) {
  return <li {...props} data-stop={state} aria-current={state === "here" ? "step" : undefined} />;
}
