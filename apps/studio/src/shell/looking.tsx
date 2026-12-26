import { Notice } from "@repo/ui";

import { useWords } from "../i18n/words.ts";
import { goBackToOwn, roleLookedAt } from "./looked-at.ts";
import { useMe } from "./me.ts";
import { words } from "./words.ts";

/** Says on every page that an owner sees Studio with another role, and leads back. */
export function Looking() {
  const text = useWords(words);
  const { isLooking, role } = useMe();
  if (!isLooking) return null;
  const goBack = () =>
    goBackToOwn(`/studio/settings/roles/${encodeURIComponent(roleLookedAt() ?? "")}`);
  return (
    <div className="bg-background sticky top-(--frame-top) z-10 mx-auto w-full max-w-7xl px-4 pt-5 pb-2 md:px-8 print:hidden">
      <Notice
        tone="waiting"
        title={text.looking(role.label)}
        actions={[{ label: text.backToOwn, onAction: goBack }]}
      >
        <span className="max-md:hidden">{text.lookingWhy}</span>
      </Notice>
    </div>
  );
}
