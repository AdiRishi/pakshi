import type { Json } from "@repo/definition/wire";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { assert, expect, it } from "vitest";

import { randomFrom } from "../random.ts";
import { collection, openSite, signedInAs, siteOf, text } from "../site.ts";

const day = 86_400_000;

const optional = { kind: "text", optional: true } as const;
/** A release of the shop. All of them write to the same tables. */
interface Release {
  readonly isModerated: boolean;
  readonly hasMore: boolean;
}
const shopAs = ({ isModerated, hasMore }: Release) =>
  siteOf(
    {
      things: collection("records", { name: text }),
      reviews: collection(
        "records",
        {
          words: text,
          code: optional,
          photos: {
            kind: "list",
            optional: true,
            fields: { name: text, ...(hasMore && { file: { kind: "file", optional: true } }) },
          },
          thingId: { kind: "reference", to: "things", optional: true, whenDeleted: "clear" },
          shopId: { kind: "reference", to: "things", optional: true, whenDeleted: "delete" },
          size: optional,
          likes: { kind: "number", optional: true },
          price: { kind: "price", currencies: hasMore ? ["GBP", "EUR"] : ["GBP"], optional: true },
          ...(hasMore && {
            more: optional,
            album: { kind: "list", optional: true, fields: { name: text } },
            photo: { kind: "file", optional: true },
          }),
        },
        {
          owned: true,
          whenAccountDeleted: "delete",
          unique: [["code"]],
          ...(isModerated && { moderated: { except: ["size", "likes"] } }),
        },
      ),
    },
    { payments: { currencies: { GBP: "stripe", EUR: "stripe" } } },
  );

type Values = Record<string, Json>;
const atOnce = ["size", "likes"];
/** One has a column of its own, and the others stand together in one. */
const onlyInMore = ["more", "album", "photo"];
const lists = ["photos", "album"];
const waitingIn = ({ hasMore }: Release) => [
  "words",
  "code",
  "photos",
  "thingId",
  "shopId",
  "price",
  ...(hasMore ? onlyInMore : []),
];
const only = (values: Values, names: readonly string[]): Values =>
  Object.fromEntries(
    names.map((name) => [name, values[name] ?? (lists.includes(name) ? [] : null)] as const),
  );

const readPhotos = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      file: Schema.optionalKey(Schema.NullOr(Schema.Json)),
    }),
  ),
);
/** The photos as a release shows them. It leaves out an empty file, and one that it doesn't know. */
const photosAs = ({ hasMore }: Release, { photos = [] }: Values) =>
  readPhotos(photos ?? []).map(({ id, name, file = null }) => ({
    id,
    name,
    ...(hasMore && file !== null && { file: byId(file) }),
  }));
const readPrice = Schema.decodeUnknownSync(
  Schema.NullOr(Schema.Struct({ GBP: Schema.Json, EUR: Schema.optionalKey(Schema.Json) })),
);
/** The price in the currencies of a release. */
function priceAs({ hasMore }: Release, { price = null }: Values) {
  const { GBP, EUR } = readPrice(price) ?? {};
  return GBP === undefined ? null : { GBP, ...(hasMore && EUR !== undefined && { EUR }) };
}
const pay = (minor: number, currency: string) => ({ $money: [minor, currency] });
const priceOf = ({ hasMore }: Release, minor: number) => ({
  GBP: pay(minor, "GBP"),
  ...(hasMore && { EUR: pay(minor * 2, "EUR") }),
});
/** What a release shows of a record. */
const shownBy = (release: Release, values: Values, names: readonly string[]) =>
  Object.fromEntries(
    Object.entries({
      ...only(values, names),
      photos: photosAs(release, values),
      price: priceAs(release, values),
    }).map(([name, value]) => [name, name === "photos" ? value : byId(value)] as const),
  );

/** A file by its ID alone, because its address is another one for everybody. */
const storedFile = Schema.Struct({ $stored: Schema.Struct({ id: Schema.String }) });
const readFile = Schema.decodeUnknownOption(storedFile);
const byId = (value: Json) => Option.getOrElse(readFile(value), () => value);

const isUpload = Schema.is(Schema.Struct({ $file: Schema.Int }));
const uploadedFile = Schema.decodeUnknownSync(storedFile);
const submittedItems = Schema.decodeUnknownSync(Schema.Array(Schema.JsonObject));

/** Only new items and uploads need IDs from the write response. */
function withIds(sent: Values, saved: Values) {
  const values = { ...sent };
  if (isUpload(sent["photo"])) values["photo"] = uploadedFile(saved["photo"]);
  for (const field of lists) {
    if (!(field in sent)) continue;
    const items = readPhotos(saved[field]);
    const submitted = submittedItems(sent[field]);
    expect(items).toHaveLength(submitted.length);
    values[field] = submitted.map((item, index) => {
      const assigned = items[index];
      assert.isDefined(assigned);
      return {
        id: assigned.id,
        ...item,
        ...(isUpload(item["file"]) && { file: uploadedFile(assigned.file) }),
      };
    });
  }
  return values;
}

/** What should be true of a record, without any table. */
interface Expected {
  readonly owner: string;
  latest: Values;
  /** What everybody reads. */
  online: Values | null;
  mark: { state: "waiting" | "sent_back"; note: string | null; words: string } | null;
  isGone: boolean;
}

/** The rules, as a person would tell them. */
class Rules {
  readonly records = new Map<string, Expected>();
  things: string[] = [];
  release: Release;
  constructor(release: Release) {
    this.release = release;
  }
  isThere = (thing: Json) => this.things.some((one) => one === thing);
  get live() {
    return [...this.records].filter(([, { isGone }]) => !isGone);
  }
  /** An empty field says nothing, so a release that adds one doesn't change what waits. */
  words = ({ latest }: Pick<Expected, "latest">) =>
    JSON.stringify(
      Object.entries(shownBy(this.release, latest, waitingIn(this.release))).filter(
        ([, value]) => value !== null && !(Array.isArray(value) && value.length === 0),
      ),
    );
  isOnline = (one: Expected) =>
    one.online !== null && this.words({ latest: one.online }) === this.words(one);
  wait(one: Expected) {
    const words = this.words(one);
    if (one.mark?.words !== words) one.mark = { state: "waiting", note: null, words };
  }
  keepUp(one: Expected) {
    if (one.online) Object.assign(one.online, only(one.latest, atOnce));
  }
  saved(one: Expected) {
    if (!this.release.isModerated) return;
    this.keepUp(one);
    this.wait(one);
    if (this.isOnline(one)) one.mark = null;
  }
  /** Staff don't see an amount in a currency that this release doesn't have, so it stays. */
  approvedPrice({ latest, online }: Expected) {
    const price = priceAs(this.release, latest);
    const { EUR } = readPrice(online?.["price"] ?? null) ?? {};
    return price && !this.release.hasMore && EUR !== undefined ? { ...price, EUR } : price;
  }
  approve(one: Expected) {
    const before = readPhotos(one.online?.["photos"] ?? []);
    one.online = {
      ...one.online,
      ...only(one.latest, [...waitingIn(this.release), ...atOnce]),
      photos: photosAs(this.release, one.latest).map((photo) => ({
        ...(!this.release.hasMore && before.find(({ id }) => id === photo.id)),
        ...photo,
      })),
      price: this.approvedPrice(one),
    };
    one.mark = null;
  }
  remove(one: Expected) {
    Object.assign(one, { isGone: true, online: null, mark: null });
  }
  loseThing(thing: string) {
    this.things = this.things.filter((one) => one !== thing);
    for (const [, one] of this.live) {
      if (one.latest["shopId"] === thing) {
        this.remove(one);
        continue;
      }
      if (one.latest["thingId"] === thing) one.latest["thingId"] = null;
      if (!this.release.isModerated) continue;
      if (one.online?.["shopId"] === thing) {
        one.online = null;
        one.mark ??= { state: "waiting", note: null, words: "" };
      }
      if (one.online?.["thingId"] === thing) one.online["thingId"] = null;
      if (one.mark) one.mark.words = this.words(one);
      if (this.isOnline(one)) one.mark = null;
    }
  }
  goLive(next: Release) {
    const before = this.release;
    this.release = next;
    if (!next.isModerated || (before.isModerated && before.hasMore === next.hasMore)) return;
    for (const [, one] of this.live) {
      this.keepUp(one);
      if (before.isModerated) {
        if (one.mark) one.mark.words = this.words(one);
        else if (!this.isOnline(one)) this.wait(one);
      } else if (one.mark) {
        this.wait(one);
        const named = ["thingId", "shopId"].flatMap((name) => one.online?.[name] ?? []);
        if (named.some((thing) => !this.isThere(thing))) one.online = null;
      } else if (!this.isOnline(one)) this.approve(one);
      if (this.isOnline(one)) one.mark = null;
    }
  }
  /** After so long, only the live release is stored. */
  passLong() {
    for (const [id, one] of this.records) {
      if (one.isGone) this.records.delete(id);
      if (!this.release.isModerated) Object.assign(one, { online: null, mark: null });
      if (this.release.hasMore) continue;
      for (const values of [one.latest, one.online ?? {}]) {
        for (const name of onlyInMore) delete values[name];
        values["photos"] = photosAs(this.release, values);
      }
    }
  }
}

/** What can happen, and what happens more often. */
const deeds = [
  ["create", 3],
  ["change", 4],
  ["counter", 2],
  ["again", 1],
  ["approve", 3],
  ["send back", 2],
  ["delete", 1],
  ["bring back", 1],
  ["erase", 1],
  ["thing", 2],
  ["lose", 1],
  ["release", 4],
  ["roll back", 1],
  ["long", 1],
] as const;
const often = deeds.flatMap(([deed, times]) => Array.from({ length: times }, () => deed));

const readModeration = Schema.decodeUnknownSync(
  Schema.Struct({
    state: Schema.optionalKey(Schema.String),
    note: Schema.optionalKey(Schema.NullOr(Schema.String)),
    isOnline: Schema.optionalKey(Schema.Boolean),
  }),
);

async function refused(work: Promise<unknown>, code: "invalid" | "duplicate" | "condition") {
  await expect(work).rejects.toMatchObject({
    code,
    ...(code === "duplicate" && { fields: ["code"] }),
  });
}

async function walk(seed: number, steps: number) {
  const { below, pick, chance } = randomFrom(seed);
  const first = { isModerated: chance(0.7), hasMore: chance(0.5) };
  const rules = new Rules(first);
  const site = await openSite(shopAs(first));
  const owners = { asha: await site.account("asha"), tom: await site.account("tom") };
  let stored = [{ number: 1, release: first }];
  const done: string[] = [];
  const named = (id: string) => ({ collection: "reviews", id });

  for (let step = 0; step < steps; step += 1) {
    site.clock.now += 1000;
    const { release, live } = rules;
    const [id, one] = live.length ? pick(live) : [];
    const does = pick(often);
    done.push(`${does} ${id?.slice(0, 4) ?? ""} ${JSON.stringify(rules.release)}`);
    const isTaken = (code: Json, by?: string) =>
      code !== null && live.some(([other, { latest }]) => other !== by && latest["code"] === code);
    const some = (photos: Json = []) => ({
      words: pick(["a", "b", "c"]),
      ...(chance(0.3) && { code: pick(["x", "y", "z", null]) }),
      ...(chance(0.6) && {
        photos: [...readPhotos(photos), ...pick([[], [{ name: "one" }], [{ name: "two" }]])]
          .slice(-2)
          .map((photo) => ({
            ...photo,
            ...(release.hasMore && chance(0.7) && { file: pick([{ $file: 0 }, null]) }),
          })),
      }),
      ...(chance(0.4) && { thingId: pick([null, ...rules.things]) }),
      ...(chance(0.2) && { shopId: pick([null, ...rules.things]) }),
      ...(chance(0.3) && { size: pick(["S", "M"]) }),
      ...(chance(0.4) && { price: pick([null, priceOf(release, 5), priceOf(release, 6)]) }),
      ...(release.hasMore && chance(0.4) && { more: pick(["1", "2", null]) }),
      ...(release.hasMore && chance(0.4) && { album: pick([[], [{ name: "one" }]]) }),
      ...(release.hasMore && chance(0.4) && { photo: pick([{ $file: 0 }, null]) }),
    });
    const files = [new File(["A shawl"], "shawl.txt", { type: "text/plain" })];
    const change = async (known: Expected, record: string, set: Values, isOwners = chance(0.7)) => {
      const saving = site.write([{ change: "update", ...named(record), values: set, if: null }], {
        ...(isOwners && signedInAs(known.owner)),
        files,
      });
      if ("code" in set && isTaken(set["code"] ?? null, record))
        return refused(saving, "duplicate");
      const [saved] = await saving;
      assert.isOk(saved);
      Object.assign(known.latest, withIds(set, saved));
      // Whoever saves a record leaves no amount in a currency that is gone.
      known.latest["price"] = priceAs(release, known.latest);
      rules.saved(known);
      return undefined;
    };

    if (does === "create") {
      const owner = pick([owners.asha, owners.tom]);
      const values = some();
      const saving = site.create("reviews", values, { ...signedInAs(owner), files });
      if (isTaken(values["code"] ?? null)) await refused(saving, "duplicate");
      else {
        const { id: record, ...saved } = await saving;
        const latest = withIds(values, saved);
        const made = { owner, latest, online: null, mark: null, isGone: false };
        rules.records.set(record, made);
        rules.saved(made);
      }
    } else if (does === "thing")
      rules.things.push((await site.create("things", { name: "One" })).id);
    else if (does === "lose" && rules.things.length) {
      const thing = pick(rules.things);
      await site.delete("things", thing);
      rules.loseThing(thing);
    } else if (does === "erase" && chance(0.3)) {
      const userId = pick(["asha", "tom"] as const);
      const owner = owners[userId];
      await site.people("accounts.delete_user", { userId });
      owners[userId] = await site.account(userId);
      for (const [key, known] of rules.records)
        if (known.owner === owner) rules.records.delete(key);
    } else if (does === "release") {
      const next = { isModerated: chance(0.7), hasMore: chance(0.5) };
      const number = await site.prepareRelease(shopAs(next));
      await site.activate(number);
      stored.push({ number, release: next });
      rules.goLive(next);
    } else if (does === "roll back") {
      const { number, release: next } = pick(stored);
      await site.activate(number);
      rules.goLive(next);
    } else if (does === "long") {
      // The newest one stays, because the number of a forgotten release is given again.
      const number = await site.prepareRelease(shopAs(release));
      await site.activate(number);
      site.clock.now += 40 * day;
      await site.runJob("data.tidy", {});
      stored = [{ number, release }];
      rules.passLong();
    } else if (does === "bring back") {
      const gone = [...rules.records].filter(([, { isGone }]) => isGone);
      if (!gone.length) continue;
      const [back, known] = pick(gone);
      const { latest } = known;
      const names = ["thingId", "shopId"].flatMap((name) => latest[name] ?? []);
      const missing = names.some((thing) => !rules.isThere(thing));
      const bringing = site.staff("records.bring_back", named(back));
      if (missing || isTaken(latest["code"] ?? null))
        await refused(bringing, missing ? "invalid" : "duplicate");
      else {
        await bringing;
        known.isGone = false;
        rules.saved(known);
      }
    } else if (id !== undefined && one) {
      if (does === "change")
        await change(one, id, some(shownBy(release, one.latest, ["photos"])["photos"]));
      if (does === "counter") await change(one, id, { likes: below(9) });
      if (does === "again" && release.isModerated && one.online) {
        const { price = null, ...others } = shownBy(release, one.online, waitingIn(release));
        // Nobody can write a price that lacks one of the currencies.
        const isWhole = !release.hasMore || price === null || "EUR" in (readPrice(price) ?? {});
        await change(one, id, { ...others, ...(isWhole && { price }) }, false);
      }
      if (does === "delete") {
        await site.delete("reviews", id);
        rules.remove(one);
      }
      if (release.isModerated && does === "approve") {
        await site.staff("records.approve", named(id));
        if (one.mark) rules.approve(one);
      }
      if (release.isModerated && does === "send back") {
        const note = `Note ${step}`;
        const sending = site.staff("records.send_back", { ...named(id), note });
        if (one.mark) {
          await sending;
          one.mark = { ...one.mark, state: "sent_back", note };
        } else await refused(sending, "condition");
      }
    }

    const names = [...waitingIn(rules.release), ...atOnce];
    const why = `seed ${seed}\n${done.slice(-12).join("\n")}`;
    const shown = (values: Values) => {
      const { GBP = null, EUR = GBP } = priceAs(rules.release, values) ?? {};
      return { ...shownBy(rules.release, values, names), price: EUR };
    };
    // A reader gets one amount, here the one in euros if there is one.
    const seenIn = ({ price = null, ...values }: Values) => ({
      ...shownBy(rules.release, values, names),
      price,
    });
    const read = async (
      options: { latest?: true; currency: string },
      asker?: ReturnType<typeof signedInAs>,
    ) => (await site.list("reviews", options, asker)).items;
    const { isModerated } = rules.release;
    const all = await read({ currency: "EUR", ...(isModerated && { latest: true }) });
    const everybody = isModerated ? await read({ currency: "EUR" }, signedInAs(null)) : [];
    const online = new Map(everybody.map((entry) => [entry.id, entry]));
    const known = new Map(all.map((entry) => [entry.id, entry]));
    const ids = [
      ...new Set([...known.keys(), ...online.keys(), ...rules.live.map(([key]) => key)]),
    ];
    const found = ids.map((key) => {
      const [latest, seen] = [known.get(key), online.get(key)];
      const { state, note, isOnline } = readModeration(latest?.["moderation"] ?? {});
      return {
        latest: latest && seenIn(latest),
        online: seen && seenIn(seen),
        state,
        note,
        isOnline,
      };
    });
    const expected = ids.map((key) => {
      const entry = rules.records.get(key);
      if (!entry || entry.isGone) return "gone";
      const { latest, online: seen, mark } = entry;
      if (!isModerated) return { latest: shown(latest) };
      const { state = "approved", note = null } = mark ?? {};
      return {
        latest: shown(latest),
        online: seen ? shown(seen) : undefined,
        state,
        note,
        isOnline: seen !== null,
      };
    });
    const isRight = (place: number) =>
      JSON.stringify(found[place]) === JSON.stringify(expected[place]);
    const wrong = ids.flatMap((_, place) =>
      isRight(place) ? [] : [{ found: found[place], expected: expected[place] }],
    );
    if (wrong.length) return { why, wrong };
  }
  return null;
}

it.each(Array.from({ length: 25 }, (_, place) => place + 1))(
  "keeps what staff approved apart from what waits, whatever goes live (%i)",
  async (seed) => {
    expect(await walk(seed, 80)).toBeNull();
  },
);
