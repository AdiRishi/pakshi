import type { SiteDefinition } from "@repo/definition";
import { findText, isPlural, type Reader, readerOf, write } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  type EmailPlace,
  emailPlaces,
  Limits,
  type ShownEmail,
  staffReader,
  staffRefusal,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { email } from "../contract/index.ts";
import { Email } from "../email.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { OwnTexts } from "../writing/write.ts";
import { drawEmail } from "./draw.ts";
import { readChanged, readOwnTexts, saveOwnTexts, strayBraces } from "./texts.ts";

const longest = { subject: 200, heading: 200, opening: 2000, note: 2000, button: 60 } as const;
const anHour = { most: 20, minutes: 60 };

type Kind = Pick<ShownEmail, "canChange" | "labels" | "texts">;

const pakshisTexts = ({ texts }: Pick<Kind, "texts">, reader: Reader) => {
  const own: { [Place in EmailPlace]?: string } = {};
  for (const place of emailPlaces) {
    const text = findText(texts[place] ?? "", reader)?.text;
    if (text !== undefined && !isPlural(text)) own[place] = text;
  }
  return own;
};

/**
 * Whether this site sends it. The first part of its ID is the part of the site that it belongs to, so
 * nobody finds emails about orders on a site without a shop.
 */
const isSent = ({ id, to }: Pick<ShownEmail, "id" | "to">, site: SiteDefinition) =>
  site.email !== undefined && to === "visitors" && Object.hasOwn(site, id.split(".")[0] ?? "");

/** What staff do with the emails to visitors. `emails` are those of all modules. */
export const changing = <Services>(emails: () => readonly ShownEmail<Services>[]) => {
  const all = Effect.map(Call, ({ release }) =>
    emails().filter((one) => isSent(one, release.definition)),
  );

  const none = () => staffRefusal("not_found", forStaff.said("change.none"));
  const find = Effect.fnUntraced(function* (id: string) {
    const found = (yield* all).find((one) => one.id === id);
    return found ?? (yield* none());
  });
  const readerIn = Effect.fnUntraced(function* (language: string) {
    const { definition } = (yield* Call).release;
    return definition.languages.includes(language) ? readerOf(language, definition) : yield* none();
  });

  const draw = Effect.fnUntraced(function* ({
    id,
    language,
    texts,
  }: InputOf<typeof email, "preview">) {
    const kind = yield* find(id);
    const reader = yield* readerIn(language);
    const staff = yield* staffReader;
    if (!texts) return yield* drawEmail(kind, reader);
    const { own, problems } = check(kind, texts, { reader, staff, path: "texts" });
    return problems.length ? yield* refuse(problems) : yield* drawEmail(kind, reader, own);
  });

  return {
    list: Effect.fn("email.list")(function* () {
      const reader = yield* staffReader;
      const changed = yield* readChanged;
      return (yield* all).map(({ id, title, when }) => ({
        id,
        title: write(title, reader),
        when: write(when, reader),
        changed: changed(id),
      }));
    }),
    open: Effect.fn("email.open")(function* ({ id }: InputOf<typeof email, "open">) {
      const kind = yield* find(id);
      const staff = yield* staffReader;
      const { languages } = (yield* Call).release.definition;
      return {
        id,
        title: write(kind.title, staff),
        when: write(kind.when, staff),
        places: kind.canChange,
        values: Object.entries(kind.labels).map(([name, label]) => ({
          name,
          label: write(label, staff),
        })),
        languages: yield* Effect.forEach(
          languages,
          Effect.fnUntraced(function* (language) {
            const reader = yield* readerIn(language);
            return {
              language,
              ...(yield* readOwnTexts(kind, language)),
              pakshis: pakshisTexts(kind, reader),
            };
          }),
        ),
      };
    }),
    preview: Effect.fn("email.preview")(function* (input: InputOf<typeof email, "preview">) {
      const { composed, isReal } = yield* draw(input);
      return { ...composed, isReal };
    }),
    change: Effect.fn("email.change")(function* ({ id, texts }: InputOf<typeof email, "change">) {
      const kind = yield* find(id);
      const staff = yield* staffReader;
      const checked = yield* Effect.forEach(
        Object.entries(texts),
        Effect.fnUntraced(function* ([language, own]) {
          const reader = yield* readerIn(language);
          const path = `texts.${language}`;
          return [language, check(kind, own, { reader, staff, path })] as const;
        }),
      );
      const problems = checked.flatMap(([, result]) => result.problems);
      if (problems.length) return yield* refuse(problems);
      yield* saveOwnTexts(id, new Map(checked.map(([language, { own }]) => [language, own])));
    }),
    send_to_myself: Effect.fn("email.sendToMyself")(function* (
      input: InputOf<typeof email, "send_to_myself">,
    ) {
      const { staff } = yield* Call;
      if (!staff) return yield* staffRefusal("invalid", forStaff.said("change.nobody"));
      const { letter } = yield* draw(input);
      const name = ["email", "to myself", staff.id];
      if (!(yield* (yield* Limits).take([{ name, ...anHour }])))
        return yield* staffRefusal("too_many", forStaff.said("change.tooMany"));
      yield* (yield* Email).send({ ...letter, to: staff.email, secret: false });
    }),
  };
};

/** Leaves out what says the same as Pakshi, and finds what couldn't be filled in. */
function check(
  { canChange, labels, texts: names }: Kind,
  texts: OwnTexts,
  {
    reader,
    staff,
    path,
  }: { readonly reader: Reader; readonly staff: Reader; readonly path: string },
) {
  const pakshis = pakshisTexts({ texts: names }, reader);
  const own: { [Place in EmailPlace]?: string } = {};
  const problems = emailPlaces.flatMap((place) => {
    const isLong = place === "opening" || place === "note";
    const text = (isLong ? texts[place] : texts[place]?.replaceAll(/\s+/gu, " "))?.trim();
    if (!text || text === pakshis[place]) return [];
    const stray = strayBraces(text, labels);
    const wrong = !canChange.includes(place)
      ? forStaff.said("change.fixed")
      : stray !== undefined
        ? forStaff.said("change.unknown", { name: stray })
        : text.length > longest[place]
          ? forStaff.said("change.tooLong", { most: longest[place] })
          : null;
    own[place] = text;
    if (wrong === null) return [];
    const label = write(forStaff.said(`place.${place}`), staff);
    return [{ field: "texts", path: `${path}.${place}`, label, message: write(wrong, staff) }];
  });
  return { own, problems };
}

const refuse = (problems: ReturnType<typeof check>["problems"]) =>
  staffRefusal(
    "invalid",
    { lines: problems.map(({ label, message }) => `${label}: ${message}`) },
    { problems },
  );
