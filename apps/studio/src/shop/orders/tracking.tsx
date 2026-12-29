import { TextField, type FormField } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { words } from "./words.ts";

interface TrackingProps extends FormField<string> {
  isScanned?: boolean;
}

export function Tracking(field: TrackingProps) {
  const text = useWords(words);
  return <TextField label={text.tracking} hint={text.trackingHint} {...field} />;
}
