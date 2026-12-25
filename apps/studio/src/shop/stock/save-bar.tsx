import { useTranslation } from "react-i18next";

import { Button } from "../../components/button.tsx";
import { LeaveGuard } from "../../components/leave-guard.tsx";
import { Alert } from "../../components/states.tsx";
import { useExplain } from "../../errors.ts";
import type { Counting } from "./use-counting.ts";

/** Says how many numbers wait to be saved, and saves them together. */
export function SaveBar({ counting: { changes, isWrong, save } }: { counting: Counting }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const count = changes.length;
  return (
    <>
      {save.error && (
        <div className="mt-4">
          <Alert>{explain(save.error)}</Alert>
        </div>
      )}
      {count > 0 && (
        <div className="bg-paper border-line sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-t py-3 lg:bottom-0">
          <Button
            variant="primary"
            pending={save.isPending}
            disabled={isWrong}
            onClick={() => save.mutate()}
          >
            {t("stock.save", { count })}
          </Button>
          <p className="text-muted min-w-0 flex-1 basis-60 text-sm text-pretty">
            {t("stock.saveHelp")}
          </p>
        </div>
      )}
      <LeaveGuard isUnsaved={() => count > 0} warns={count > 0} />
    </>
  );
}
