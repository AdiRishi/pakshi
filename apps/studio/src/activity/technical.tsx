import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { CopyButton } from "../components/copy-button.tsx";

/** Keeps identifiers and raw data within reach of a developer and out of everyone else's way. */
export function Technical({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <details className="group">
      <summary className="text-muted hover:text-ink -ml-1 inline-flex min-h-10 cursor-pointer list-none items-center gap-1 rounded-md pr-2 lg:min-h-8 [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="size-4 transition-transform duration-150 group-open:rotate-90"
        />
        {t("activity.technical")}
      </summary>
      <dl className="bg-mist mt-1.5 mb-1 grid gap-x-6 gap-y-2.5 rounded-lg p-4 sm:grid-cols-[auto_minmax(0,1fr)]">
        {children}
      </dl>
    </details>
  );
}

interface FactProps {
  label: string;
  children: ReactNode;
  copy?: { text: string; label: string };
}

export function Fact({ label, children, copy }: FactProps) {
  return (
    <div className="grid gap-x-6 sm:col-span-2 sm:grid-cols-subgrid">
      <dt className="text-muted">{label}</dt>
      <dd className="flex min-w-0 items-start gap-1 tabular-nums">
        <span className="min-w-0 wrap-anywhere">{children}</span>
        {copy && (
          <span className="-my-1.5">
            <CopyButton {...copy} />
          </span>
        )}
      </dd>
    </div>
  );
}
