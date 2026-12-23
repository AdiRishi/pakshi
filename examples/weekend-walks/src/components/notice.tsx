import type { ReactNode } from "react";

export function Notice({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <div className="page pt-10 pb-24 sm:pt-16">
      <h1 className="display">{title}</h1>
      {hint && <p className="mt-6 text-xl">{hint}</p>}
      {children && <p className="mt-8 text-xl font-bold">{children}</p>}
    </div>
  );
}
