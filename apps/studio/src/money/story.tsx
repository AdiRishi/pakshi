import { Section, Timeline } from "@repo/ui";

import { useWords } from "../i18n/words.ts";
import { useNotes, type About } from "../notes/notes.tsx";
import type { Payment } from "./data.ts";
import { words } from "./words.ts";

interface StoryProps extends Pick<Payment, "story"> {
  /** What it happened to, for the notes of the team about it. */
  about: About;
}

/** What happened to a payment, a membership or an order, with notes. It comes with the oldest first. */
export function Story({ story, about }: StoryProps) {
  const text = useWords(words);
  const notes = useNotes(about);
  // What happened in one moment also stands the other way round.
  const happened = story
    .map(({ at, words: title }, index) => ({ id: String(index), at, title }))
    .toReversed();
  const items = [...happened, ...notes.items].toSorted((one, other) => other.at - one.at);
  return (
    <Section title={text.story} action={notes.action}>
      {notes.failure}
      {items.length > 0 && <Timeline label={text.story} items={items} />}
      {notes.dialog}
    </Section>
  );
}
