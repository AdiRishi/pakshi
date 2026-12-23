import {
  blocks,
  boolean,
  collection,
  content,
  datetime,
  group,
  media,
  number,
  reference,
  richText,
  text,
  type ContentBinding,
} from "@pakshi/content";
import { defineSite, type Client } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

const calendar = content({
  locales: ["en", "fr"],
  defaultLocale: "en",
  collections: {
    leaders: collection({ publishing: true, fields: { name: text({ required: true }) } }),
    walks: collection({
      publishing: true,
      fields: {
        title: text({ localized: true, required: true }),
        startLocation: text({ key: "meetingPoint" }),
        places: number(),
        startsAt: datetime({ required: true }),
        guided: boolean(),
        leader: reference("leaders"),
        assistants: reference("leaders", { many: true }),
        details: group({ image: media(), story: richText() }),
        body: blocks({
          stop: { name: text({ required: true }) },
          photo: { key: media({ required: true }) },
        }),
      },
      indexes: [["startsAt"], ["startLocation", "startsAt"]],
    }),
  },
});

const config = defineSite({
  modules: {
    calendar,
    account: {
      id: "account",
      client(binding: { name(): Promise<string> }) {
        return { name: () => binding.name() };
      },
    },
  },
});

export async function render(binding: RuntimeBinding<typeof config>) {
  const site: Client<typeof config> = createClient(config, binding);
  const page = await site.calendar.walks.list({
    locale: "fr",
    fallback: true,
    where: {
      startLocation: "Clock tower",
      startsAt: { gte: new Date() },
      guided: true,
      places: { lte: 30 },
      leader: "ada",
    },
    orderBy: { startsAt: "asc" },
    include: { leader: true, assistants: true },
  });
  const walk = page.items[0];
  if (!walk) return null;
  const data = walk.data;
  const first = data.body?.[0];
  return {
    visitor: await site.account.name(),
    title: data.title.toUpperCase(),
    start: data.startLocation?.trim(),
    startsAt: data.startsAt.toISOString(),
    leader: data.leader?.data.name.toUpperCase(),
    count: data.assistantsIds.length,
    helpers: data.assistants.map((entry) => entry.data.name),
    first: first?.type === "photo" ? first.data.key : first?.data.name,
    image: data.details?.image,
  };
}

export async function published(site: Client<typeof config>) {
  const walk = await site.calendar.walks.get("one");
  if (!walk) return;
  // @ts-expect-error A reference is not expanded by default.
  walk.data.leader.data.name.toUpperCase();
  // @ts-expect-error The referenced leader may be unpublished.
  walk.data.leaderId.toLowerCase();
  // @ts-expect-error Public reads never provide private preview images.
  walk.previewImages?.["key"]?.src.startsWith("data:");
  // @ts-expect-error The storage key is not a field name in this build.
  walk.data.meetingPoint?.trim();
  return walk.data.leaderId?.toUpperCase();
}

export async function preview(site: Client<typeof config>, token: string) {
  const draft = await site.calendar.preview(token);
  if (draft?.collection === "walks") {
    // @ts-expect-error A draft can omit a field required on the live site.
    draft.data.title.toUpperCase();
    const image = draft.data.details?.image;
    return {
      title: draft.data.title?.toUpperCase(),
      preview: image && draft.previewImages?.[image]?.src,
    };
  }
  return draft?.data.name;
}

export async function rejectInvalidCalls(binding: ContentBinding, site: Client<typeof config>) {
  // @ts-expect-error A site using two modules needs both sets of RPC methods.
  createClient(config, binding);
  // @ts-expect-error A misspelled collection must not resolve.
  await site.calendar.trails.list();
  // @ts-expect-error Staff operations are not on the site client.
  await site.calendar.walks.save({});
  // @ts-expect-error Locale names come from the site configuration.
  await site.calendar.walks.get("one", { locale: "de" });
  // @ts-expect-error Unknown fields cannot broaden a filter.
  await site.calendar.walks.list({ where: { name: "Ada" } });
  // @ts-expect-error Only references can be expanded.
  await site.calendar.walks.list({ include: { title: true } });
  // @ts-expect-error Date filters accept a Date instead of its wire representation.
  await site.calendar.walks.list({ where: { startsAt: { gte: "2026-12-01" } } });
  // @ts-expect-error An empty range would drop the filter.
  await site.calendar.walks.list({ where: { startsAt: {} } });
  // @ts-expect-error Numeric fields require numeric filters.
  await site.calendar.walks.list({ where: { places: "12" } });
  // @ts-expect-error Relationships need an equality filter and cannot be sorted.
  await site.calendar.walks.list({ orderBy: { leader: "desc" } });
}

content({
  locales: ["en"],
  defaultLocale: "en",
  collections: {
    // @ts-expect-error A reference must name a collection defined on this site.
    walks: collection({ publishing: true, fields: { leader: reference("missing") } }),
  },
});
