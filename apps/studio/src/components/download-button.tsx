import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";

import { useExplain } from "../errors.ts";
import { useWords } from "../i18n/words.ts";
import { Button } from "./button.tsx";
import { download } from "./download.ts";
import { toasts } from "./toasts.tsx";
import { words } from "./words.ts";

/** Gives a whole list or report as a file. */
export function DownloadButton({ make }: { make: () => Promise<Parameters<typeof download>[0]> }) {
  const text = useWords(words);
  const explain = useExplain();
  const file = useMutation({
    mutationFn: make,
    onSuccess: download,
    onError: (error) => toasts.add({ type: "error", title: explain(error) }),
  });
  return (
    <Button icon={<Download aria-hidden />} pending={file.isPending} onClick={() => file.mutate()}>
      {text.download}
    </Button>
  );
}
