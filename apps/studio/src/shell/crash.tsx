import type { ErrorComponentProps } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { Empty } from "../components/states.tsx";

export function Crash({ error }: ErrorComponentProps) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="px-6 py-10">
      <Empty title={t("error.crash")} help={t("error.crashHelp")}>
        <Button variant="primary" onClick={() => location.reload()}>
          {t("error.reload")}
        </Button>
      </Empty>
      <details className="text-muted text-sm">
        <summary>{t("error.forDeveloper")}</summary>
        <pre className="mt-2 wrap-anywhere whitespace-pre-wrap">{String(error)}</pre>
      </details>
    </div>
  );
}
