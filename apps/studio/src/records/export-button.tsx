import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api, type Question } from "../api.ts";
import { Button } from "../components/button.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";

/** Gives the whole list as a file, with the filters that it has now. */
export function ExportButton({ input }: { input: Question<"records.export"> }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const download = useMutation({
    mutationFn: () => api.call("records.export", input),
    onSuccess: ({ name, csv }) => {
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      Object.assign(document.createElement("a"), { href: url, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
    onError: (error) => toasts.add({ type: "error", title: explain(error) }),
  });
  return (
    <Button
      icon={<Download aria-hidden />}
      pending={download.isPending}
      onClick={() => download.mutate()}
    >
      {t("listing.export")}
    </Button>
  );
}
