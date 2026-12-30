import { content, defineSite, field, single } from "pakshi";
import { RichText } from "pakshi/react";
import { expectTypeOf } from "vitest";

const guest = { name: field.text(), topic: field.text() };
const fields = {
  host: field.group({ fields: { ...guest, live: field.boolean() } }),
  cohost: field.group({ fields: guest, optional: true }),
  guests: field.list({ fields: guest }),
  schedule: field.blocks({ types: { interview: guest, break: { minutes: field.number() } } }),
  story: field.richText({ blocks: { interview: guest } }),
};
const site = defineSite({
  name: "Radio",
  timeZone: "Europe/London",
  languages: ["en"],
  data: { shows: content({ fields }), home: single({ fields }) },
});

const { shows, home } = site.system.data;
const draft = await shows.drafts.create({});
expectTypeOf(draft.host.topic).toEqualTypeOf<string | null>();
expectTypeOf(draft.host.live).toEqualTypeOf<boolean>();
expectTypeOf(draft.cohost).toBeNullable();
for (const guest of draft.guests) {
  expectTypeOf(guest.id).toEqualTypeOf<string>();
  expectTypeOf(guest.name).toEqualTypeOf<string | null>();
}
for (const slot of draft.schedule) {
  if (slot.type === "break") expectTypeOf(slot.minutes).toEqualTypeOf<number | null>();
  else expectTypeOf(slot.topic).toEqualTypeOf<string | null>();
}
if (draft.story) {
  await RichText({
    value: draft.story,
    blocks: {
      interview({ topic }) {
        expectTypeOf(topic).toEqualTypeOf<string | null>();
        return topic;
      },
    },
  });
}
const page = await home.drafts.get();
if (page) expectTypeOf(page.host.name).toEqualTypeOf<string | null>();

const published = await shows.get({ id: draft.id });
if (published) {
  expectTypeOf(published.host.topic).toEqualTypeOf<string>();
  for (const guest of published.guests) expectTypeOf(guest.name).toEqualTypeOf<string>();
  for (const slot of published.schedule) {
    if (slot.type === "break") expectTypeOf(slot.minutes).toEqualTypeOf<number>();
  }
}
