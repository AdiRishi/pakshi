import { toast } from "@ui-sdk/react/toast";
import { Copy } from "lucide-react";

import { useUi } from "../app/context.ts";
import { Button } from "./button.tsx";

interface CopyProps {
  text: string;
  /** Such as "Copy the address". */
  label: string;
}

export function CopyButton({ text, label }: CopyProps) {
  const { texts } = useUi();
  return (
    <Button
      label={label}
      variant="quiet"
      isIconOnly
      icon={<Copy aria-hidden />}
      onAction={async () => {
        await navigator.clipboard.writeText(text);
        toast.success(texts.copied);
      }}
    />
  );
}

/** Something to type or paste elsewhere, such as a command, with a button that copies it. */
export function CopyText({ text, label }: CopyProps) {
  return (
    <div className="bg-muted rounded-ui flex items-center gap-2 ps-3">
      <code className="min-w-0 flex-1 overflow-x-auto bg-transparent p-0 py-2 whitespace-pre">
        {text}
      </code>
      <CopyButton text={text} label={label} />
    </div>
  );
}
