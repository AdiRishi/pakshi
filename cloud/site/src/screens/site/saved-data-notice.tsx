import { Notice, useFormat } from "@repo/ui";

import type { planPreview } from "../../pages/site";
import { useWords } from "../../words";
import { words } from "./preview-words";

export type Plan = Exclude<Awaited<ReturnType<typeof planPreview>>, { readonly problem: string }>;

export function SavedDataNotice({ plan }: { readonly plan: Plan }) {
  const text = useWords(words);
  const { day } = useFormat();
  if (!plan.isKnown) return <p className="text-muted-foreground">{text.leavesUnknown}</p>;
  const values = plan.values.map(({ place, entries }) => text.inEntries(place, entries));
  if (!values.length && !plan.remarks.length) return null;
  const keptUntil = day(plan.keptUntil.toISOString().slice(0, 10));
  return (
    <Notice tone="waiting" title={text.leavesTitle}>
      {values.length > 0 && <p>{text.leavesBehind(values.join(", "), keptUntil)}</p>}
      {plan.values.some(({ isInside }) => isInside) && <p>{text.nestedValues}</p>}
      {plan.remarks.map((remark) => (
        <p key={remark}>{remark}</p>
      ))}
    </Notice>
  );
}
