import { Loaded } from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import clsx from "clsx";

import { useWords } from "../i18n/words.ts";
import { letters } from "./data.ts";
import type { LetterText } from "./pretended.ts";
import { words } from "./words.ts";

interface LetterPreviewProps {
  language: string;
  text: LetterText;
  /** It has the height of the window beside the fields. */
  isBeside: boolean;
}

/** The letter as its readers get it. */
export function LetterPreview({ language, text: shown, isBeside }: LetterPreviewProps) {
  const text = useWords(words);
  const query = useQuery({
    queryKey: ["letters.preview", language, shown],
    queryFn: () => letters.call("letters.preview", { language, text: shown }),
    placeholderData: keepPreviousData,
  });
  return (
    <Loaded from={query}>
      {({ html }) => (
        <section aria-label={text.preview} className="grid gap-2">
          <p className="wrap-anywhere">
            <span className="text-muted-foreground">{text.subject}:</span> {shown.subject}
          </p>
          <iframe
            title={text.preview}
            // No scripts and no way out of it. A link in it opens nothing.
            sandbox=""
            srcDoc={html.replace("<head>", '<head><base target="_blank">')}
            className={clsx(
              "border-border rounded-ui w-full border bg-white",
              isBeside ? "h-[calc(100dvh-6.5rem)]" : "h-[70dvh]",
            )}
          />
        </section>
      )}
    </Loaded>
  );
}
