import { Section, Timeline } from "@repo/ui";

import { useWords } from "../i18n/words.ts";
import type { Payment } from "./data.ts";
import { words } from "./words.ts";

/** What happened to a payment, a membership or an order. It comes with the oldest first. */
export function Story({ story }: Pick<Payment, "story">) {
  const text = useWords(words);
  // What happened in one moment also stands the other way round.
  const items = story.map(({ at, words: title }, index) => ({ id: String(index), at, title }));
  return (
    <Section title={text.story}>
      <Timeline label={text.story} items={items.toReversed()} />
    </Section>
  );
}
