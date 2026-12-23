import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

export function useCopy(text: string) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(timer);
  }, [copied]);

  function copy() {
    navigator.clipboard.writeText(text).then(() => setCopied(true), reportError);
  }
  return { copied, copy };
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation();
  const { copied, copy } = useCopy(text);
  return (
    <>
      <button
        type="button"
        aria-label={copied ? t("common.copied") : label}
        title={label}
        onClick={copy}
        className="text-muted hover:bg-mist hover:text-ink grid size-8 shrink-0 place-items-center rounded-md"
      >
        {copied ? (
          <Check aria-hidden className="text-mint-ink size-4" />
        ) : (
          <Copy aria-hidden className="size-4" />
        )}
      </button>
      <output className="sr-only">{copied && t("common.copied")}</output>
    </>
  );
}
