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
await shows.drafts.update(draft.id, {
  host: { ...draft.host, name: "Kim" },
  guests: [...draft.guests, { name: "Pat", topic: null }],
  schedule: draft.schedule,
  story: draft.story,
});
// @ts-expect-error A draft may omit a topic, but it must still be text.
await shows.drafts.update(draft.id, { host: { topic: 42 } });

const page = await home.drafts.get();
if (page) expectTypeOf(page.host.name).toEqualTypeOf<string | null>();

const published = await shows.get({ id: draft.id });
if (published) {
  await shows.drafts.update(draft.id, { story: published.story });
  expectTypeOf(published.host.topic).toEqualTypeOf<string>();
  for (const guest of published.guests) expectTypeOf(guest.name).toEqualTypeOf<string>();
  for (const slot of published.schedule) {
    if (slot.type === "break") expectTypeOf(slot.minutes).toEqualTypeOf<number>();
  }
}
