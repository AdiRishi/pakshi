import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useExplain } from "../errors.ts";
import { Button } from "./button.tsx";
import { download } from "./download.ts";
import { toasts } from "./toasts.tsx";

/** Gives a whole list or report as a file. */
export function DownloadButton({ make }: { make: () => Promise<Parameters<typeof download>[0]> }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const file = useMutation({
    mutationFn: make,
    onSuccess: download,
    onError: (error) => toasts.add({ type: "error", title: explain(error) }),
  });
  return (
    <Button icon={<Download aria-hidden />} pending={file.isPending} onClick={() => file.mutate()}>
      {t("listing.export")}
    </Button>
  );
}
