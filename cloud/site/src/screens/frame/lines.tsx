import type { ReactNode } from "react";

export const Lines = ({ children }: { readonly children: ReactNode }) => (
  <ul className="border-border divide-border divide-y border-y">{children}</ul>
);
