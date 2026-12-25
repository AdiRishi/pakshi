import { useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { Empty, LoadFailed } from "../components/states.tsx";
import { PartMissing } from "./part.ts";

export function Crash({ error }: ErrorComponentProps) {
  const { t } = useTranslation("start");
  if (error instanceof PartMissing) return <Missing error={error} />;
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

const reloadedKey = "pakshi.studio.reloaded";

/** Loading the page again helps if there is a newer Studio, and once is enough to know. */
function Missing({ error }: { error: PartMissing }) {
  const router = useRouter();
  const [reloads] = useState(
    () => navigator.onLine && sessionStorage.getItem(reloadedKey) !== location.pathname,
  );
  useEffect(() => {
    if (!reloads) return;
    sessionStorage.setItem(reloadedKey, location.pathname);
    location.reload();
  }, [reloads]);
  if (reloads) return null;
  return (
    <div className="px-6 py-10">
      <LoadFailed
        error={error}
        retry={async () => {
          if (navigator.onLine) location.reload();
          else await router.invalidate();
        }}
      />
    </div>
  );
}
