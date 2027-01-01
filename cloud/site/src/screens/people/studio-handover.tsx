import { Notice } from "@repo/ui";

import { useWords } from "../../words";
import { words } from "./words";

export function StudioHandover() {
  const text = useWords(words);
  return (
    <Notice tone="waiting" title={text.lastStudioOwner}>
      {text.handover}
    </Notice>
  );
}
