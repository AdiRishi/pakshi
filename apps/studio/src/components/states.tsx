import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { describeError } from "../api.ts";
import { Button } from "./button.tsx";

interface EmptyProps {
  title: string;
  help?: string;
  children?: ReactNode;
}

export function Empty({ title, help, children }: EmptyProps) {
  return (
    <div className="grid justify-items-start gap-1 px-5 py-10 lg:px-8">
      <p className="text-base font-semibold">{title}</p>
      {help && <p className="text-muted max-w-prose text-pretty">{help}</p>}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}

export function LoadFailed({ error, retry }: { error: Error; retry: () => Promise<object> }) {
  const { t } = useTranslation();
  return (
    <div role="alert">
      <Empty title={t("error.load")} help={describeError(t, error)}>
        <Button
          onClick={() => {
            retry().catch(reportError);
          }}
        >
          {t("common.retry")}
        </Button>
      </Empty>
    </div>
  );
}

/** Stays invisible for a moment so a fast response does not flash placeholders. */
export function Loading({ rows }: { rows: number }) {
  const { t } = useTranslation();
  return (
    <output className="animate-late block px-5 py-6 lg:px-8">
      <span className="sr-only">{t("common.loading")}</span>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="grid gap-2 py-3">
          <div className="bg-line h-3.5 w-2/5 rounded" />
          <div className="bg-mist h-3 w-3/5 rounded" />
        </div>
      ))}
    </output>
  );
}

export function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="bg-danger-wash text-danger rounded-lg px-3.5 py-2.5 text-pretty">
      {children}
    </p>
  );
}
