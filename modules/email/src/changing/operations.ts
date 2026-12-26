import { findText, isPlural, placesIn, type Reader, readerOf, write } from "@repo/definition/texts";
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
import { type OwnTexts, writeEmail } from "../writing/write.ts";
import { drawEmail } from "./draw.ts";
import { readChanged, saveOwnTexts } from "./texts.ts";

const longest = { subject: 200, heading: 200, opening: 2000, note: 2000, button: 60 } as const;
const anHour = { most: 20, minutes: 60 };

const pakshisTexts = ({ texts }: Pick<ShownEmail, "texts">, reader: Reader) => {
  const own: { [Place in EmailPlace]?: string } = {};
  for (const place of emailPlaces) {
    const text = findText(texts[place] ?? "", reader)?.text;
    if (text !== undefined && !isPlural(text)) own[place] = text;
  }
  return own;
};

/** What staff do with the emails to visitors. `emails` are those of all modules. */
export const changing = <Services>(emails: () => readonly ShownEmail<Services>[]) => {
  const all = () => emails().filter(({ to }) => to === "visitors");

  const find = Effect.fnUntraced(function* (id: string, language: string) {
    const { definition } = (yield* Call).release;
    const one = all().find((kind) => kind.id === id);
    if (!one || !definition.languages.includes(language))
      return yield* staffRefusal("not_found", forStaff.said("change.none"));
    return { one, reader: readerOf(language, definition) };
  });

  const draw = Effect.fnUntraced(function* ({
    id,
    language,
    texts,
  }: InputOf<typeof email, "show">) {
    const { one, reader } = yield* find(id, language);
    const own = texts && (yield* check(one, texts, reader));
    return { one, reader, ...(yield* drawEmail(one, reader, own)) };
  });

  return {
    list: Effect.fn("email.list")(function* () {
      const reader = yield* staffReader;
      const changed = yield* readChanged;
      return all().map(({ id, title, canChange }) => ({
        id,
        title: write(title, reader),
        places: canChange,
        changed: (changed.get(id) ?? []).map(({ language }) => language),
      }));
    }),
    show: Effect.fn("email.show")(function* (input: InputOf<typeof email, "show">) {
      const { one, reader, texts, content, composed } = yield* draw(input);
      const staff = yield* staffReader;
      return {
        ...composed,
        texts,
        pakshis: pakshisTexts(one, reader),
        values: Object.entries(one.labels).map(([name, label]) => ({
          name,
          label: write(label, staff),
          example: writeEmail({ texts: {} }, { ...content, parts: [] }, reader, {
            subject: `{${name}}`,
          }).subject,
        })),
      };
    }),
    change: Effect.fn("email.change")(function* ({
      id,
      language,
      texts,
    }: InputOf<typeof email, "change">) {
      const { one, reader } = yield* find(id, language);
      yield* saveOwnTexts(id, language, yield* check(one, texts, reader));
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

/** Leaves out what says the same as Pakshi, and refuses what couldn't be filled in. */
const check = Effect.fnUntraced(function* <Services>(
  { canChange, labels, texts: names }: ShownEmail<Services>,
  texts: OwnTexts,
  reader: Reader,
) {
  const staff = yield* staffReader;
  const pakshis = pakshisTexts({ texts: names }, reader);
  const own: { [Place in EmailPlace]?: string } = {};
  const problems = emailPlaces.flatMap((place) => {
    const isLong = place === "opening" || place === "note";
    const text = (isLong ? texts[place] : texts[place]?.replaceAll(/\s+/gu, " "))?.trim();
    if (!text || text === pakshis[place]) return [];
    const unknown = [...placesIn(text)].filter((name) => !Object.hasOwn(labels, name));
    const wrong = !canChange.includes(place)
      ? forStaff.said("change.fixed")
      : unknown.length
        ? forStaff.said("change.unknown", { name: `{${unknown[0]}}` })
        : text.length > longest[place]
          ? forStaff.said("change.tooLong", { most: longest[place] })
          : null;
    own[place] = text;
    if (wrong === null) return [];
    const label = write(forStaff.said(`place.${place}`), staff);
    return [{ field: "texts", path: `texts.${place}`, label, message: write(wrong, staff) }];
  });
  if (!problems.length) return own;
  const says = { lines: problems.map(({ label, message }) => `${label}: ${message}`) };
  return yield* staffRefusal("invalid", says, { problems });
});
