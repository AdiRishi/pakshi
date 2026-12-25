import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api, type Question } from "../api.ts";
import { Button } from "../components/button.tsx";
import { download } from "../components/download.ts";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";

/** Gives the whole list as a file, with the filters that it has now. */
export function ExportButton({ input }: { input: Question<"records.export"> }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const make = useMutation({
    mutationFn: () => api.call("records.export", input),
    onSuccess: download,
    onError: (error) => toasts.add({ type: "error", title: explain(error) }),
  });
  return (
    <Button icon={<Download aria-hidden />} pending={make.isPending} onClick={() => make.mutate()}>
      {t("listing.export")}
    </Button>
  );
}
