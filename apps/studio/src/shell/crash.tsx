import { Empty, Failed } from "@repo/ui";
import { useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { useWords } from "../i18n/words.ts";
import { PartMissing } from "./part.ts";
import { words } from "./words.ts";

export function Crash({ error }: ErrorComponentProps) {
  const { crashed, crashedWhy, reload, forDeveloper } = useWords(words);
  if (error instanceof PartMissing) return <Missing error={error} />;
  return (
    <div role="alert" className="px-4 md:px-8">
      <Empty title={crashed} action={{ label: reload, onAction: () => location.reload() }}>
        {crashedWhy}
      </Empty>
      <details className="text-muted-foreground">
        <summary>{forDeveloper}</summary>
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
    <div className="px-4 md:px-8">
      <Failed
        error={error}
        onRetry={async () => {
          if (navigator.onLine) location.reload();
          else await router.invalidate();
        }}
      />
    </div>
  );
}
