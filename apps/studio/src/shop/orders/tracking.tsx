import { TextField, type FormField } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { words } from "./words.ts";

interface TrackingProps extends FormField<string> {
  buyer?: string;
  isScanned?: boolean;
}

export function Tracking({ buyer, ...field }: TrackingProps) {
  const text = useWords(words);
  const hint =
    buyer === undefined ? text.trackingHint : `${text.trackingHint} ${text.sendWhy(buyer)}`;
  return <TextField label={text.tracking} hint={hint} {...field} />;
}
