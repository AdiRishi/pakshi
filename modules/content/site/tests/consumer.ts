import { content } from "@pakshi/content";
import {
  blocks,
  boolean,
  collection,
  datetime,
  defineSite,
  defineSiteModule,
  group,
  media,
  number,
  reference,
  richText,
  text,
  type Client,
} from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

const config = defineSite({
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
    notes: collection({ fields: { walk: reference("walks"), body: text() } }),
  },
  modules: {
    calendar: content({ locales: ["en", "fr"], defaultLocale: "en" }),
    account: defineSiteModule({
      id: "account",
      runtime: "@example/account/runtime",
      options: {},
      client: (connection) => ({ name: () => connection.invoke<string>("name", null) }),
    }),
  },
});

export async function render(binding: RuntimeBinding) {
  const site: Client<typeof config> = createClient(config, { PAKSHI: binding });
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

export async function titles(site: Client<typeof config>) {
  const found: (string | undefined)[] = [];
  const query = {
    where: { guided: true },
    orderBy: { startsAt: "asc" },
    include: { leader: true },
  } as const;
  for await (const { data } of site.calendar.walks.all({ ...query, locale: "fr" }))
    found.push(data.title.toUpperCase(), data.leader?.data.name.trim());
  // @ts-expect-error It reads every page, so there is no limit to choose.
  site.calendar.walks.all({ limit: 10 });
  return found;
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

export async function importWalk(site: Client<typeof config>) {
  const { walks } = site.calendar;
  const created = await walks.drafts.createIfAbsent(
    "feed:42",
    { title: "Harbour", startsAt: new Date(), leader: "ada", assistants: ["lee"] },
    { locale: "fr" },
  );
  if (created.status !== "saved") return null;
  const { id, version, data } = created.draft;
  const leader: string | null = data.leaderId;
  const changed = await walks.drafts.update(id, {
    locale: "fr",
    version,
    changes: { places: null, title: leader ?? undefined },
  });
  if (changed.status === "invalid") return Object.keys(changed.errors);
  if (changed.status !== "saved") return changed.status;
  const removed = await walks.delete(id, { locale: "fr", version: changed.draft.version });
  if (removed.status === "scheduled" || removed.status === "live") return removed.locales;
  const { items, nextCursor } = await walks.drafts.list({ limit: 50 });
  return { items: items.length, nextCursor };
}

export async function rejectInvalidCalls(site: Client<typeof config>) {
  // @ts-expect-error Collections without publishing are the site's own records.
  await site.calendar.notes.list();
  // @ts-expect-error Published entries are read through Content.
  await site.data.walks.list();
  const note = await site.data.notes.get("one", { include: { walk: true } });
  const starts: Date | undefined = note?.walk?.data.startsAt;
  console.log(starts, note?.walkId?.trim());
  // @ts-expect-error An entry can be withdrawn, so it may be missing.
  note?.walk.data.title.trim();
  // @ts-expect-error A misspelled collection must not resolve.
  await site.calendar.trails.list();
  // @ts-expect-error A published entry has no unversioned write.
  await site.calendar.walks.save({});
  // @ts-expect-error Only staff publish.
  await site.calendar.walks.publish("one", { version: "1" });
  // @ts-expect-error Deleting needs the version that was read.
  await site.calendar.walks.delete("one", {});
  // @ts-expect-error A draft change is checked against the collection's fields.
  await site.calendar.walks.drafts.create({ places: "twelve" });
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

defineSite({
  modules: { content: content({ locales: ["en"], defaultLocale: "en" }) },
  collections: {
    // @ts-expect-error A reference must name a collection defined on this site.
    walks: collection({ publishing: true, fields: { leader: reference("missing") } }),
  },
});

// @ts-expect-error The default language must be one of the site's languages.
content({ locales: ["en"], defaultLocale: "fr" });
