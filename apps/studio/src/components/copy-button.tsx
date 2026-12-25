import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "./button.tsx";

function useCopy(text: string) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => {
    navigator.clipboard.writeText(text).then(() => setCopied(true), reportError);
  };
  return { copied, copy, icon: copied ? <Check aria-hidden /> : <Copy aria-hidden /> };
}

export function CopyIcon({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation();
  const { copied, copy, icon } = useCopy(text);
  return (
    <span className="relative">
      <IconButton label={label} onClick={copy}>
        {icon}
      </IconButton>
      <output className="sr-only">{copied && t("common.copied")}</output>
    </span>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation();
  const { copied, copy, icon } = useCopy(text);
  return (
    <Button variant="primary" icon={icon} onClick={copy}>
      <span aria-live="polite">{copied ? t("common.copied") : label}</span>
    </Button>
  );
}
