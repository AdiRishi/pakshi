import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { ask } from "../../api.ts";
import { Button } from "../../components/button.tsx";
import { Dialog, DialogActions } from "../../components/dialog.tsx";
import { Empty, Loading, LoadFailed } from "../../components/states.tsx";
import { formatMoment } from "../../format/dates.ts";
import { useClock } from "../../shell/site.ts";

/** Who counted something, when, and what they found. */
export function StockHistory({
  variant,
  name,
  onClose,
}: {
  variant: string;
  name: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const clock = useClock();
  const query = useQuery(ask("shop.stock_changes", { variant }));
  const say = (count: number | null) => (count === null ? t("stock.endless") : String(count));
  return (
    <Dialog
      open
      title={t("stock.historyOf", { name })}
      description={t("stock.historyHelp")}
      onClose={onClose}
    >
      {query.isPending && <Loading rows={3} />}
      {query.error && <LoadFailed error={query.error} retry={() => query.refetch()} />}
      {query.data?.length === 0 && <Empty title={t("stock.noHistory")} />}
      <ul className="divide-line mt-4 divide-y">
        {query.data?.map(({ from, to, at, by }) => (
          <li key={at} className="flex flex-wrap justify-between gap-x-4 py-2.5">
            <span className="font-medium">
              {say(from)} → {say(to)}
            </span>
            <span className="text-muted-foreground">
              {[by, formatMoment(at, clock)].filter(Boolean).join(", ")}
            </span>
          </li>
        ))}
      </ul>
      <DialogActions>
        <Button onClick={onClose}>{t("common.close")}</Button>
      </DialogActions>
    </Dialog>
  );
}
