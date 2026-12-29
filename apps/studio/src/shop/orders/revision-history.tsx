import { describeThing } from "@repo/definition/values";
import { Section, useFormat } from "@repo/ui";

import type { Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { revisionWords } from "./revision-words.ts";
import { words } from "./words.ts";

export function RevisionHistory({ history }: { history: Answer<"orders.revisions">["history"] }) {
  const text = useWords(revisionWords);
  const labels = useWords(words);
  const { moment, money } = useFormat();
  if (!history.length) return null;
  return (
    <Section title={text.history}>
      <ol className="divide-border divide-y">
        {history.toReversed().map(({ number, by, at, before, after, currency }) => (
          <li key={number} className="grid gap-1 py-2 wrap-anywhere">
            <strong>{text.revision(number)}</strong>
            <p>
              <s className="text-muted-foreground">
                {describeThing(before)} · {money(before.value, currency)}
              </s>{" "}
              {describeThing(after)} · {money(after.value, currency)}
            </p>
            <p>
              {labels.total} · {money(after.total, currency)}
            </p>
            <p className="text-muted-foreground">{[moment(at), by].filter(Boolean).join(" · ")}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}
